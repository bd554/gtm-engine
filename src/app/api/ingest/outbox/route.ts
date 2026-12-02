/**
 * POST /api/ingest/outbox — Claude's drafted emails land in the Outbox as
 * "Drafted". Nothing is ever sent from here: a teammate reviews and clicks Send in
 * the app. Drafts to anyone on the never-email list, exact repeats (same
 * address + type today) and second first-emails are skipped and reported.
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { todayIST } from "@/lib/dates";
import { normEmail } from "@/lib/format";
import { suppressionReason } from "@/lib/leads";
import { checkDraft } from "@/lib/outreach";
import { styleIssues } from "@/lib/email-style";
import { EMAIL_STATUSES, OUTBOX_TYPES, SIDES } from "@/lib/vocab";

export const dynamic = "force-dynamic";

function ciEnum<T extends readonly [string, ...string[]]>(values: T) {
  return z.preprocess(
    (v) => (typeof v === "string" ? (values.find((x) => x.toLowerCase() === v.trim().toLowerCase()) ?? v.trim()) : v),
    z.enum(values),
  );
}

const text = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => (v ?? "").trim().slice(0, max));

const Item = z.object({
  leadId: z.number().int().positive().nullish(),
  side: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(SIDES)),
  name: text(120),
  company: text(160),
  toEmail: z
    .string()
    .transform((v) => normEmail(v))
    .refine((v) => v !== "", "must be a valid email address"),
  emailStatus: ciEnum(EMAIL_STATUSES).optional().default("Unverified"),
  type: ciEnum(OUTBOX_TYPES),
  subject: z.string().trim().min(1, "is required").max(300, "is over 300 characters"),
  body: z.string().trim().min(1, "is required").max(10_000, "is over 10,000 characters"),
  notes: text(2000),
});

const Body = z.object({
  items: z.array(z.unknown()).min(1, "Send at least one draft.").max(50, "Send at most 50 drafts per request."),
});

type ItemResult = {
  index: number;
  status: "drafted" | "suppressed" | "duplicate" | "already_emailed" | "invalid";
  outboxId?: number;
  reason?: string;
  /** Drafted, but this would stop Send in the app (unverified address, missing opt-out line...) */
  warning?: string;
  /** Lines that make it read like a template: rewrite the draft and post it again */
  styleIssues?: string[];
};

function issues(err: z.ZodError) {
  return err.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message }));
}

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Expected {items: [...] (1-50)}.", issues: issues(parsed.error) }, { status: 400 });
  }

  const db = await getDb();
  const today = todayIST();
  const results: ItemResult[] = [];

  // Lead ids that exist, in one query.
  const askedIds = parsed.data.items
    .map((i) => (i && typeof i === "object" ? (i as { leadId?: unknown }).leadId : undefined))
    .filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n > 0);
  const known = askedIds.length
    ? new Set(
        (await db.select({ id: schema.leads.id }).from(schema.leads).where(inArray(schema.leads.id, askedIds))).map((r) => r.id),
      )
    : new Set<number>();

  for (const [index, raw] of parsed.data.items.entries()) {
    const item = Item.safeParse(raw);
    if (!item.success) {
      results.push({ index, status: "invalid", reason: issues(item.error).map((i) => `${i.path || "item"}: ${i.message}`).join("; ").slice(0, 500) });
      continue;
    }
    const d = item.data;
    if (d.leadId && !known.has(d.leadId)) {
      results.push({ index, status: "invalid", reason: `There is no lead #${d.leadId}.` });
      continue;
    }

    const blocked = await suppressionReason({ email: d.toEmail, company: d.company });
    if (blocked) {
      results.push({ index, status: "suppressed", reason: `On the never-email list: ${blocked}` });
      continue;
    }

    const same = await db.query.outbox.findFirst({
      where: and(eq(sql`lower(${schema.outbox.toEmail})`, d.toEmail), eq(schema.outbox.type, d.type), eq(schema.outbox.draftedOn, today)),
      columns: { id: true },
    });
    if (same) {
      results.push({ index, status: "duplicate", outboxId: same.id, reason: `Already in the Outbox today (#${same.id}).` });
      continue;
    }

    if (d.type === "First email") {
      const earlier = await db.query.outbox.findFirst({
        where: and(
          eq(sql`lower(${schema.outbox.toEmail})`, d.toEmail),
          eq(schema.outbox.type, "First email"),
          inArray(schema.outbox.status, ["Sent", "Replied", "Bounced", "Opted out"]),
        ),
        columns: { id: true, sentAt: true },
      });
      if (earlier) {
        results.push({
          index,
          status: "already_emailed",
          outboxId: earlier.id,
          reason: `This address already got a first email${earlier.sentAt ? ` on ${earlier.sentAt.toISOString().slice(0, 10)}` : ""}; draft a follow-up instead.`,
        });
        continue;
      }
    }

    const [row] = await db
      .insert(schema.outbox)
      .values({
        leadId: d.leadId ?? null,
        side: d.side,
        name: d.name,
        company: d.company,
        toEmail: d.toEmail,
        emailStatus: d.emailStatus,
        type: d.type,
        subject: d.subject,
        body: d.body,
        notes: d.notes,
        status: "Drafted",
        draftedOn: today,
      })
      .returning();
    const problem = await checkDraft(row);
    const style = styleIssues(row.body);
    results.push({ index, status: "drafted", outboxId: row.id, ...(problem ? { warning: problem } : {}), ...(style.length ? { styleIssues: style } : {}) });
  }

  const drafted = results.filter((r) => r.status === "drafted").length;
  const invalid = results.filter((r) => r.status === "invalid").length;
  return NextResponse.json({ results, drafted, skipped: results.length - drafted - invalid, invalid });
}
