/**
 * POST /api/ingest/contacted — add people to the Contacted list (the
 * never-pitch-twice list): a LinkedIn note a teammate sent by hand, a reply to a
 * public post, or rows imported from a spreadsheet. Up to 200 per request.
 *
 * - A repeat is skipped: same email and date, or (with no email) same
 *   company, person and date.
 * - With `suppress: true`, or an outcome of "Not interested", "Opted out" or
 *   "Bounced", the person also goes on the never-email list: their email, or
 *   (a client with no email) their company. A bounce only blocks the address.
 * - Nothing is sent, and the lead itself isn't changed.
 *
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { addDays, isYmd, todayIST } from "@/lib/dates";
import { normCompany, normEmail } from "@/lib/format";
import { CONTACT_CHANNELS, CONTACT_OUTCOMES, SIDES, type Side } from "@/lib/vocab";

export const dynamic = "force-dynamic";
/** A few queries per entry: 200 entries can take a while on a hosted database. */
export const maxDuration = 60;

/** A real calendar date "YYYY-MM-DD" (isYmd alone lets 2026-13-45 through). */
const realYmd = (s: string) => isYmd(s) && addDays(s, 0) === s;

/** The Contacted outcomes, plus "Opted out" (stored as "Not interested", blocked as "Opted out"). */
const OUTCOMES_IN = [...CONTACT_OUTCOMES, "Opted out"] as const;
/** Outcomes that always put the person on the never-email list, with the reason used there. */
const BLOCKING: Record<string, string> = { "Not interested": "Not interested", "Opted out": "Opted out", Bounced: "Bounced" };

const text = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => (v ?? "").trim().slice(0, max));

function ciEnum<T extends readonly [string, ...string[]]>(values: T) {
  return z.preprocess(
    (v) => (typeof v === "string" ? (values.find((x) => x.toLowerCase() === v.trim().toLowerCase()) ?? v.trim()) : v),
    z.enum(values),
  );
}

const Entry = z.object({
  side: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(SIDES)),
  company: text(200),
  website: text(300),
  person: text(200),
  email: z
    .string()
    .nullish()
    .transform((v) => (v ?? "").trim())
    .refine((v) => !v || normEmail(v) !== "", "doesn't look like an email address (leave it out if unknown)")
    .transform((v) => normEmail(v)),
  contactedOn: z
    .string()
    .trim()
    .refine(realYmd, "contactedOn must be YYYY-MM-DD.")
    .nullish()
    .transform((v) => v ?? todayIST())
    .refine((v) => v <= todayIST(), "contactedOn can't be in the future."),
  /** One of CONTACT_CHANNELS, e.g. "Email", "LinkedIn note", "Public reply". */
  channel: ciEnum(CONTACT_CHANNELS).optional(),
  outcome: ciEnum(OUTCOMES_IN).optional().default("No reply"),
  notes: text(2000),
  leadId: z.number().int().positive().nullish(),
  /** Also put them on the never-email list. */
  suppress: z.boolean().optional(),
});

const Body = z.object({
  entries: z.array(z.unknown()).min(1, "Send at least one entry.").max(200, "Send at most 200 entries per request."),
});

type Blocked = { kind: "email" | "company"; value: string; added: boolean };
type ItemResult = {
  index: number;
  status: "added" | "duplicate" | "invalid";
  contactedId?: number;
  leadId?: number | null;
  neverEmail?: Blocked[];
  reason?: string;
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
    return NextResponse.json({ error: "Expected {entries: [...] (1-200)}.", issues: issues(parsed.error) }, { status: 400 });
  }

  const db = await getDb();
  const results: ItemResult[] = [];
  const seen = new Set<string>();

  for (const [index, raw] of parsed.data.entries.entries()) {
    const item = Entry.safeParse(raw);
    if (!item.success) {
      results.push({ index, status: "invalid", reason: issues(item.error).map((i) => `${i.path || "entry"}: ${i.message}`).join("; ").slice(0, 500) });
      continue;
    }
    const e = item.data;
    const side = e.side as Side;
    if (!e.company && !e.person && !e.email) {
      results.push({ index, status: "invalid", reason: "An entry needs at least a company, a person or an email." });
      continue;
    }

    // The lead: the one given, else the same email (or, for a client, the same company) on that side.
    let leadId: number | null = null;
    if (e.leadId) {
      const found = await db.query.leads.findFirst({ where: eq(schema.leads.id, e.leadId), columns: { id: true } });
      if (!found) {
        results.push({ index, status: "invalid", reason: `There is no lead #${e.leadId}.` });
        continue;
      }
      leadId = found.id;
    } else if (e.email || (e.company && side === "client")) {
      const found = await db.query.leads.findFirst({
        where: and(
          eq(schema.leads.side, side),
          e.email ? eq(schema.leads.email, e.email) : eq(sql`lower(${schema.leads.company})`, e.company.toLowerCase()),
        ),
        columns: { id: true },
      });
      leadId = found?.id ?? null;
    }

    // Repeats: same email + date, or same company + person + date when there's no email.
    const key = e.email
      ? `e|${e.email}|${e.contactedOn}`
      : `c|${e.company.toLowerCase()}|${e.person.toLowerCase()}|${e.contactedOn}`;
    let existingId: number | undefined;
    if (!seen.has(key)) {
      const existing = await db.query.contacted.findFirst({
        where: e.email
          ? and(eq(sql`lower(${schema.contacted.email})`, e.email), eq(schema.contacted.contactedOn, e.contactedOn))
          : and(
              eq(sql`lower(${schema.contacted.email})`, ""),
              eq(sql`lower(${schema.contacted.company})`, e.company.toLowerCase()),
              eq(sql`lower(${schema.contacted.person})`, e.person.toLowerCase()),
              eq(schema.contacted.contactedOn, e.contactedOn),
            ),
        columns: { id: true },
      });
      existingId = existing?.id;
    }
    const duplicate = seen.has(key) || existingId !== undefined;
    seen.add(key);

    let contactedId = existingId;
    if (!duplicate) {
      const [row] = await db
        .insert(schema.contacted)
        .values({
          side,
          company: e.company,
          website: e.website,
          person: e.person,
          email: e.email,
          contactedOn: e.contactedOn,
          channel: e.channel ?? "",
          outcome: e.outcome === "Opted out" ? "Not interested" : e.outcome,
          notes: e.notes,
          leadId,
        })
        .returning({ id: schema.contacted.id });
      contactedId = row.id;
    }

    // The never-email list (also for a repeat, so resending with suppress: true still blocks).
    const neverEmail: Blocked[] = [];
    const reason = BLOCKING[e.outcome] ?? (e.suppress ? "Manual" : "");
    if (reason) {
      const entries: { kind: "email" | "company"; value: string }[] = [];
      if (e.email) entries.push({ kind: "email", value: e.email });
      else if (reason !== "Bounced" && side === "client" && normCompany(e.company)) entries.push({ kind: "company", value: normCompany(e.company) });
      for (const s of entries) {
        const ins = await db
          .insert(schema.suppression)
          .values({ ...s, reason, note: `From the Contacted list (API)${contactedId ? `, #${contactedId}` : ""}` })
          .onConflictDoNothing({ target: [schema.suppression.kind, schema.suppression.value] })
          .returning({ id: schema.suppression.id });
        neverEmail.push({ ...s, added: ins.length > 0 });
      }
    }

    results.push({
      index,
      status: duplicate ? "duplicate" : "added",
      contactedId,
      leadId,
      ...(neverEmail.length ? { neverEmail } : {}),
      ...(duplicate ? { reason: e.email ? `Already on the Contacted list for ${e.contactedOn}.` : `Already on the Contacted list (same company and person) for ${e.contactedOn}.` } : {}),
      ...(reason && !neverEmail.length ? { reason: "No email (or, for a client, company) to put on the never-email list." } : {}),
    });
  }

  const count = (s: ItemResult["status"]) => results.filter((r) => r.status === s).length;
  return NextResponse.json({
    results,
    added: count("added"),
    duplicates: count("duplicate"),
    invalid: count("invalid"),
    neverEmailAdded: results.reduce((n, r) => n + (r.neverEmail?.filter((b) => b.added).length ?? 0), 0),
  });
}
