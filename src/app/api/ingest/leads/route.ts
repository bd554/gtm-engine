/**
 * POST /api/ingest/leads — Claude's scheduled runs push curated leads here.
 * Every lead goes through addLead (dedupe, never-email list, never pitch twice,
 * scoring, timeline, Slack). Auth: Bearer INGEST_API_KEY.
 *
 * Scoring v2: send `facts` (the fact sheet, with quotes copied
 * from `signalText`) and the engine scores the lead with the one rulebook in
 * src/lib/score.ts; fit and signal are then ignored. A lead the rules reject
 * (outside your services, not buying, outside your market, a red flag, too old) is not
 * saved: it comes back as "rejected" with the reason, and is listed in
 * Leads → Rejected → Rejected posts so the team can see it.
 */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { addDays, istDateTime, isYmd } from "@/lib/dates";
import { normEmail } from "@/lib/format";
import { addLead, type LeadInput } from "@/lib/leads";
import { Facts } from "@/lib/facts-input";
import { DOMAINS, EMAIL_STATUSES, SIDES, SIGNAL_TYPES } from "@/lib/vocab";
import { repeatField, trackField } from "@/lib/track";

export const dynamic = "force-dynamic";

/** A real calendar date "YYYY-MM-DD" (isYmd alone lets 2026-13-45 through). */
const realYmd = (s: string) => isYmd(s) && addDays(s, 0) === s;

/** Optional text: null/undefined → undefined; trimmed and cut to `max` chars. */
const text = (max: number) =>
  z
    .union([z.string(), z.number()])
    .nullish()
    .transform((v) => (v === null || v === undefined ? undefined : String(v).trim().slice(0, max)));

/** Case-insensitive match onto a fixed list. */
function ciEnum<T extends readonly [string, ...string[]]>(values: T) {
  return z.preprocess(
    (v) => (typeof v === "string" ? (values.find((x) => x.toLowerCase() === v.trim().toLowerCase()) ?? v.trim()) : v),
    z.enum(values),
  );
}

const ymd = z
  .string()
  .trim()
  .refine(realYmd, "Use a YYYY-MM-DD date.")
  .nullish()
  .transform((v) => v ?? undefined);

const score = z
  .number()
  .int("Use a whole number 0-3.")
  .min(0)
  .max(3)
  .nullish()
  .transform((v) => v ?? undefined);

const LeadItem = z.object({
  side: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(SIDES)),
  name: text(120),
  company: text(160),
  role: text(120),
  website: text(300),
  city: text(80),
  /** Unknown domains become "Other" rather than failing the lead. */
  domain: z
    .string()
    .nullish()
    .transform((v) => {
      const s = (v ?? "").trim();
      if (!s) return undefined;
      return DOMAINS.find((d) => d.toLowerCase() === s.toLowerCase()) ?? "Other";
    }),
  stack: text(200),
  agency: text(160),
  agencyQuote: z.number().int().min(0).max(100_000_000).nullish().transform((v) => v ?? undefined),
  portfolio: text(500),
  profileLink: text(500),
  source: text(80),
  signalType: z
    .string()
    .nullish()
    .transform((v) => {
      const s = (v ?? "").trim();
      if (!s) return undefined;
      return SIGNAL_TYPES.find((t) => t.toLowerCase() === s.toLowerCase()) ?? s.slice(0, 60);
    }),
  signalDate: ymd,
  signalLink: text(2000),
  signalText: text(4000),
  fit: score,
  signal: score,
  email: text(254).refine((v) => !v || normEmail(v) !== "", "Doesn't look like an email address (leave it out if unknown)"),
  emailSource: text(80),
  emailStatus: ciEnum(EMAIL_STATUSES).optional(),
  channel: text(80),
  status: text(40),
  contactedOn: ymd,
  nextStep: text(300),
  nextDate: ymd,
  wonOn: ymd,
  notes: text(4000),
  aiSummary: text(1000),
  painPoint: text(120),
  tone: z
    .preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(["playful", "straight", ""]))
    .optional(),
  /** "Account to grow" (or "grow") for a high-fit business with no ask yet. */
  track: trackField,
  repeatPotential: repeatField,
  facts: Facts.optional(),
});

const Body = z.object({
  leads: z.array(z.unknown()).min(1, "Send at least one lead.").max(50, "Send at most 50 leads per request."),
  notify: z.boolean().optional(),
  allowContacted: z.boolean().optional(),
});

type ItemResult = {
  index: number;
  status: "created" | "duplicate" | "suppressed" | "already_contacted" | "invalid" | "rejected" | "error";
  /** Scoring v2: the tier and why ("A1 Hot: …"). */
  tier?: string;
  why?: string;
  leadId?: number;
  reason?: string;
};

function issues(err: z.ZodError) {
  return err.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message }));
}

function errText(err: unknown): string {
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
  return (cause || (err instanceof Error ? err.message.split("\nparams:")[0] : String(err))).slice(0, 200);
}

const SIGNAL_SOURCE: Record<string, string> = { crustdata: "crustdata", theirstack: "theirstack", news: "news" };

/** A lead the rules rejected still shows in Leads → Rejected → Rejected posts, so the team sees everything the rules drop. */
async function logRejected(item: z.infer<typeof LeadItem>, reason: string): Promise<void> {
  try {
    const db = await getDb();
    const key = (item.signalLink || [item.company, item.name, item.signalDate].filter(Boolean).join("|")).slice(0, 500);
    if (!key) return;
    await db
      .insert(schema.signals)
      .values({
        source: SIGNAL_SOURCE[(item.source ?? "").toLowerCase()] ?? "research",
        platform: "web",
        externalId: `lead:${key}`,
        url: item.signalLink ?? "",
        author: [item.name, item.company].filter(Boolean).join(" · ").slice(0, 300),
        title: (item.company || item.name || "").slice(0, 300),
        text: (item.signalText ?? "").slice(0, 4000),
        postedAt: item.signalDate ? istDateTime(item.signalDate, "09:00") : null,
        query: `daily lead run (${item.source || "research"})`,
        status: "rejected",
        verdict: `Rejected by the rules: ${reason}`.slice(0, 1000),
        processedAt: new Date(),
      })
      .onConflictDoNothing();
  } catch (err) {
    console.error("[ingest/leads] could not log the rejected lead:", errText(err));
  }
}

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Expected {leads: [...] (1-50), notify?: boolean, allowContacted?: boolean}.", issues: issues(parsed.error) },
      { status: 400 },
    );
  }

  const db = await getDb();
  const [run] = await db.insert(schema.jobRuns).values({ job: "ingest", status: "running" }).returning({ id: schema.jobRuns.id });

  const results: ItemResult[] = [];
  for (const [index, raw] of parsed.data.leads.entries()) {
    const item = LeadItem.safeParse(raw);
    if (!item.success) {
      const why = issues(item.error)
        .map((i) => `${i.path || "lead"}: ${i.message}`)
        .join("; ");
      results.push({ index, status: "invalid", reason: why.slice(0, 500) });
      continue;
    }
    try {
      const input: LeadInput = { ...item.data, addedBy: "claude" };
      const r = await addLead(input, "claude", { notify: parsed.data.notify, allowContacted: parsed.data.allowContacted });
      if (r.status === "created") results.push({ index, status: "created", leadId: r.lead.id, tier: r.lead.tier, why: r.lead.scoreWhy || undefined });
      else if (r.status === "duplicate") results.push({ index, status: "duplicate", leadId: r.leadId, reason: r.reason });
      else if (r.status === "rejected") {
        results.push({ index, status: "rejected", reason: r.reason, tier: "Reject" });
        await logRejected(item.data, r.reason);
      } else results.push({ index, status: r.status, reason: r.reason });
    } catch (err) {
      console.error("[ingest/leads] addLead failed:", errText(err));
      results.push({ index, status: "error", reason: "Could not save this lead (server error)." });
    }
  }

  const count = (s: ItemResult["status"]) => results.filter((r) => r.status === s).length;
  const summary = {
    created: count("created"),
    duplicates: count("duplicate"),
    suppressed: count("suppressed"),
    alreadyContacted: count("already_contacted"),
    rejected: count("rejected"),
    invalid: count("invalid"),
    errors: count("error"),
  };
  await db
    .update(schema.jobRuns)
    .set({
      status: summary.errors ? (summary.errors === results.length ? "failed" : "partial") : "ok",
      stats: { kind: "leads", received: results.length, ...summary },
      finishedAt: new Date(),
    })
    .where(eq(schema.jobRuns.id, run.id));

  return NextResponse.json({ results, ...summary });
}
