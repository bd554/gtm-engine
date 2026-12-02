/**
 * POST /api/agent/leads/<id>/reached-out — someone on the team reached this
 * lead outside the GTM engine: a scheduled check saw an email to them in
 * Gmail's Sent folder, or a DM was sent by hand.
 *
 * Body: { by: "<teammate's email>", method?: "Email" | "LinkedIn DM" | ..., note?, subject? }
 * It does what "Done" does for that teammate: moves the lead to Contacted with
 * a follow-up date, records it on the never-pitch-twice list, makes them the
 * owner if nobody is, and skips any email draft still waiting for the lead, so
 * nobody sends them a second first email. Nothing is sent.
 * A lead already past New / MQL is left as it is (`alreadyContacted`).
 *
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { userIdByEmail } from "@/lib/people";
import { markReachedOut, REACH_OUT_METHODS, TO_REACH_STATUSES } from "@/lib/reach-out";

export const dynamic = "force-dynamic";

const Body = z.object({
  by: z.string().trim().toLowerCase().email("`by` must be the teammate's email address."),
  method: z
    .preprocess((v) => (typeof v === "string" ? (REACH_OUT_METHODS.find((m) => m.toLowerCase() === v.trim().toLowerCase()) ?? v) : v), z.enum(REACH_OUT_METHODS))
    .optional(),
  note: z.string().trim().max(500).optional(),
  subject: z.string().trim().max(300).optional(),
});

export async function POST(req: Request, ctx: RouteContext<"/api/agent/leads/[id]/reached-out">) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Lead id must be a positive whole number." }, { status: 400 });
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const parsed = Body.safeParse(json.data);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join(" ") }, { status: 400 });
  const { by, method, note, subject } = parsed.data;

  if (!(await userIdByEmail(by))) return NextResponse.json({ error: `${by} is not an active teammate in the GTM engine.` }, { status: 400 });
  const db = await getDb();
  const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, id) });
  if (!lead) return NextResponse.json({ error: `There is no lead #${id}.` }, { status: 404 });
  if (!(TO_REACH_STATUSES as readonly string[]).includes(lead.status)) {
    return NextResponse.json({ ok: true, leadId: id, status: lead.status, alreadyContacted: true });
  }

  const how = method ?? "Email";
  const line = note || (how === "Email" ? `Emailed from Gmail${subject ? `: "${subject}"` : ""} (seen in Sent).` : `Reached out by ${how}, outside the GTM engine.`);
  const updated = await markReachedOut(id, by, line, { method: how });

  // A first email still waiting for this lead would be a second pitch: skip it.
  const skipped = await db
    .update(schema.outbox)
    .set({ status: "Skipped", error: `Skipped: already emailed by hand (${by}).` })
    .where(and(eq(schema.outbox.leadId, id), eq(schema.outbox.status, "Drafted"), eq(schema.outbox.type, "First email")))
    .returning({ id: schema.outbox.id });

  return NextResponse.json({ ok: true, leadId: id, status: updated?.status ?? "Contacted", skippedDrafts: skipped.map((s) => s.id) });
}
