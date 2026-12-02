/**
 * POST /api/agent/outbox/:id — Claude records what happened to a sent email:
 * {status: "Replied" | "Opted out" | "Bounced", note?}. It does exactly what
 * the Outbox buttons do (see @/lib/outbox-outcomes): the Outbox row, the other
 * drafts to that person, the Contacted outcome, the never-email list (opted
 * out, bounced) and the lead's status and timeline. Nothing is sent.
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { styleIssues } from "@/lib/email-style";
import { applyOutboxOutcome, OUTBOX_OUTCOMES, OUTCOME_FROM } from "@/lib/outbox-outcomes";

export const dynamic = "force-dynamic";

const ACTOR = "claude";

const Body = z.object({
  status: z.preprocess(
    (v) => (typeof v === "string" ? (OUTBOX_OUTCOMES.find((x) => x.toLowerCase() === v.trim().toLowerCase()) ?? v) : v),
    z.enum(OUTBOX_OUTCOMES),
  ),
  /** Added to the lead's timeline note, e.g. what they said. */
  note: z.string().trim().max(2000).optional(),
});

export async function POST(req: Request, ctx: RouteContext<"/api/agent/outbox/[id]">) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Outbox id must be a positive whole number." }, { status: 400 });

  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: `Expected {status: ${OUTBOX_OUTCOMES.map((s) => `"${s}"`).join(" | ")}, note?: string}.`,
        issues: parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }
  const { status, note } = parsed.data;

  const db = await getDb();
  const item = await db.query.outbox.findFirst({ where: eq(schema.outbox.id, id) });
  if (!item) return NextResponse.json({ error: `There is no Outbox email #${id}.` }, { status: 404 });

  // Safe to resend: the same outcome twice changes nothing.
  if (item.status === status) {
    return NextResponse.json({ ok: true, outboxId: id, status, leadId: item.leadId, alreadyHandled: true });
  }
  const from = OUTCOME_FROM[status];
  if (!from.includes(item.status)) {
    return NextResponse.json(
      { error: `Outbox email #${id} is "${item.status}". "${status}" can only be set on an email that is ${from.join(" or ")}.` },
      { status: 409 },
    );
  }

  await applyOutboxOutcome(item, status, ACTOR, note ?? "");

  const lead = item.leadId
    ? await db.query.leads.findFirst({
        where: eq(schema.leads.id, item.leadId),
        columns: { id: true, status: true, nextStep: true, nextDate: true, emailStatus: true },
      })
    : null;
  return NextResponse.json({ ok: true, outboxId: id, status, leadId: item.leadId, lead: lead ?? null });
}

/**
 * PATCH /api/agent/outbox/:id {subject?, body?} — rewrite a draft that is still
 * "Drafted", for example when the ingest reply listed
 * `styleIssues`. Returns the draft's remaining style issues.
 */
const Edit = z
  .object({ subject: z.string().trim().min(1).max(200).optional(), body: z.string().trim().min(20).max(10_000).optional() })
  .refine((v) => v.subject !== undefined || v.body !== undefined, { message: "Send subject, body or both." });

export async function PATCH(req: Request, ctx: RouteContext<"/api/agent/outbox/[id]">) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Outbox id must be a positive whole number." }, { status: 400 });
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Edit.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: "Expected {subject?: string, body?: string}." }, { status: 400 });
  const db = await getDb();
  const item = await db.query.outbox.findFirst({ where: eq(schema.outbox.id, id) });
  if (!item) return NextResponse.json({ error: `There is no Outbox email #${id}.` }, { status: 404 });
  if (item.status !== "Drafted") return NextResponse.json({ error: `Outbox email #${id} is "${item.status}"; only drafts can be rewritten.` }, { status: 409 });
  const patch = { ...(parsed.data.subject ? { subject: parsed.data.subject } : {}), ...(parsed.data.body ? { body: parsed.data.body } : {}) };
  await db.update(schema.outbox).set(patch).where(eq(schema.outbox.id, id));
  return NextResponse.json({ ok: true, outboxId: id, styleIssues: styleIssues(parsed.data.body ?? item.body) });
}
