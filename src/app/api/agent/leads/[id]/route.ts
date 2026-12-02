/**
 * /api/agent/leads/:id — Claude reads or updates one lead.
 *
 * - GET: the full lead, its last 20 timeline events and its Outbox emails.
 * - PATCH: status (checked against the lead's side), a timeline note, the next
 *   step and date, the email it found, and the lead's details (name, role,
 *   company, scores, lead type, tone...). The score is recomputed as fit + signal.
 *
 * Scoring v2, one judge: a lead the v2 rules scored (scoreVersion
 * "v2") keeps its score; fit / signal sent for it are ignored with a warning.
 * Facts only add to it: `secondSignal` {link, quote} (e.g. a funding story for
 * the same company) re-scores it with the stacking bonus.
 *
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { repeatField, trackField } from "@/lib/track";
import { getDb, schema } from "@/db";
import type { NewLead } from "@/db/schema";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { addDays, isYmd } from "@/lib/dates";
import { normEmail } from "@/lib/format";
import { addLeadNote, applyScore, setLeadStatus, storedFacts, suppressionReason } from "@/lib/leads";
import { DOMAINS, EMAIL_STATUSES, statusesFor, type Side } from "@/lib/vocab";

export const dynamic = "force-dynamic";

/** A real calendar date "YYYY-MM-DD" (isYmd alone lets 2026-13-45 through). */
const realYmd = (s: string) => isYmd(s) && addDays(s, 0) === s;

const ACTOR = "claude";
const EVENTS_LIMIT = 20;
const OUTBOX_LIMIT = 20;

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/* ------------------------------------------------------------------ */
/* GET                                                                 */
/* ------------------------------------------------------------------ */

export async function GET(req: Request, ctx: RouteContext<"/api/agent/leads/[id]">) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "Lead id must be a positive whole number." }, { status: 400 });

  const db = await getDb();
  const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, id) });
  if (!lead) return NextResponse.json({ error: `There is no lead #${id}.` }, { status: 404 });

  const [events, outbox] = await Promise.all([
    db
      .select({
        id: schema.leadEvents.id,
        type: schema.leadEvents.type,
        fromStatus: schema.leadEvents.fromStatus,
        toStatus: schema.leadEvents.toStatus,
        body: schema.leadEvents.body,
        actor: schema.leadEvents.actor,
        createdAt: schema.leadEvents.createdAt,
      })
      .from(schema.leadEvents)
      .where(eq(schema.leadEvents.leadId, id))
      .orderBy(desc(schema.leadEvents.createdAt), desc(schema.leadEvents.id))
      .limit(EVENTS_LIMIT),
    db
      .select({
        id: schema.outbox.id,
        type: schema.outbox.type,
        status: schema.outbox.status,
        toEmail: schema.outbox.toEmail,
        emailStatus: schema.outbox.emailStatus,
        subject: schema.outbox.subject,
        draftedOn: schema.outbox.draftedOn,
        sentAt: schema.outbox.sentAt,
        error: schema.outbox.error,
      })
      .from(schema.outbox)
      .where(eq(schema.outbox.leadId, id))
      .orderBy(desc(schema.outbox.id))
      .limit(OUTBOX_LIMIT),
  ]);

  return NextResponse.json({ lead, events, outbox });
}

/* ------------------------------------------------------------------ */
/* PATCH                                                               */
/* ------------------------------------------------------------------ */

/** Optional text, trimmed; too long is a 400 (as for nextStep). "" clears the field. */
const str = (max: number) => z.string().trim().max(max).optional();
const score03 = z.number().int("Use a whole number 0-3.").min(0).max(3).optional();

const Body = z
  .object({
    status: z.string().trim().min(1).max(40).optional(),
    note: z.string().trim().min(1).max(4000).optional(),
    nextStep: str(300),
    /** "YYYY-MM-DD", or null / "" to clear */
    nextDate: z
      .string()
      .trim()
      .refine((v) => v === "" || realYmd(v), "nextDate must be YYYY-MM-DD (or \"\" / null to clear).")
      .nullable()
      .optional(),
    email: z.string().trim().max(254).optional(),
    emailStatus: z
      .preprocess(
        (v) => (typeof v === "string" ? (EMAIL_STATUSES.find((x) => x.toLowerCase() === v.trim().toLowerCase()) ?? v) : v),
        z.enum(EMAIL_STATUSES),
      )
      .optional(),
    emailSource: str(80),
    name: str(120),
    role: str(120),
    company: str(160),
    city: str(80),
    website: str(300),
    profileLink: str(500),
    channel: str(80),
    /** One of DOMAINS (case doesn't matter), or "" to clear. */
    domain: str(60),
    fit: score03,
    signal: score03,
    painPoint: str(120),
    tone: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(["playful", "straight", ""])).optional(),
    aiSummary: str(1000),
    /** The public reply to the lead's post, for a teammate to post by hand; "" clears it. */
    replyDraft: str(3000),
    /** "Account to grow" (or "grow") moves it to Accounts to grow; "" back to Leads. */
    track: trackField,
    /** Monthly, Occasional, One-off, or "". */
    repeatPotential: repeatField,
    /** Scoring v2: a second, separate signal for this company (link + the words that show it). Re-scores with stacking. */
    secondSignal: z
      .object({ link: z.string().trim().min(8).max(2000), quote: z.string().trim().min(4).max(300) })
      .optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "Send at least one field to change.");

/** Plain fields copied as they are, with the label used in the timeline. */
const TEXT_FIELDS = [
  ["nextStep", "next step"],
  ["emailSource", "email source"],
  ["name", "name"],
  ["role", "role"],
  ["company", "company"],
  ["city", "city"],
  ["website", "website"],
  ["profileLink", "profile link"],
  ["channel", "channel"],
  ["painPoint", "lead type"],
  ["tone", "tone"],
  ["aiSummary", "summary"],
  ["replyDraft", "reply draft"],
  ["track", "track"],
  ["repeatPotential", "repeat potential"],
] as const;

export async function PATCH(req: Request, ctx: RouteContext<"/api/agent/leads/[id]">) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "Lead id must be a positive whole number." }, { status: 400 });

  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          "Expected {status?, note?, nextStep?, nextDate?, email?, emailStatus?, emailSource?, name?, role?, company?, city?, website?, profileLink?, channel?, domain?, fit?, signal?, painPoint?, tone?, aiSummary?}.",
        issues: parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }
  const b = parsed.data;

  const db = await getDb();
  const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, id) });
  if (!lead) return NextResponse.json({ error: `There is no lead #${id}.` }, { status: 404 });

  const side = lead.side as Side;
  let status: string | undefined;
  if (b.status) {
    const allowed = statusesFor(side);
    status = allowed.find((s) => s.toLowerCase() === b.status!.toLowerCase());
    if (!status) {
      return NextResponse.json(
        { error: `"${b.status}" isn't a ${side} status.`, allowed },
        { status: 400 },
      );
    }
  }

  let domain: string | undefined;
  if (b.domain !== undefined) {
    domain = b.domain === "" ? "" : DOMAINS.find((d) => d.toLowerCase() === b.domain!.toLowerCase());
    if (domain === undefined) {
      return NextResponse.json({ error: `"${b.domain}" isn't a domain.`, allowed: DOMAINS }, { status: 400 });
    }
  }

  let email: string | undefined;
  if (b.email !== undefined) {
    email = b.email === "" ? "" : normEmail(b.email);
    if (b.email !== "" && !email) return NextResponse.json({ error: "email doesn't look like an email address." }, { status: 400 });
  }

  const warnings: string[] = [];
  const patch: Partial<NewLead> = {};
  const changed: string[] = [];
  const set = patch as Record<string, unknown>;
  const current = lead as unknown as Record<string, unknown>;

  for (const [key, label] of TEXT_FIELDS) {
    const v = b[key];
    if (v !== undefined && v !== current[key]) {
      set[key] = v;
      changed.push(label);
    }
  }
  if (domain !== undefined && domain !== lead.domain) {
    patch.domain = domain;
    changed.push("domain");
  }
  if (b.nextDate !== undefined) {
    const next = b.nextDate ? b.nextDate : null;
    if (next !== lead.nextDate) {
      patch.nextDate = next;
      changed.push("next date");
    }
  }
  if (email !== undefined && email !== lead.email) {
    patch.email = email;
    changed.push("email");
  }
  if (b.emailStatus !== undefined && b.emailStatus !== lead.emailStatus) {
    patch.emailStatus = b.emailStatus;
    changed.push("email status");
  }
  // One judge: the v2 rules own this lead's score.
  const v2 = lead.scoreVersion === "v2";
  if (v2 && (b.fit !== undefined || b.signal !== undefined) && (b.fit !== lead.fit || b.signal !== lead.signal)) {
    warnings.push(`Lead #${id} was scored by the v2 rules (${lead.scoreWhy || lead.tier}); fit and signal were not changed. Add facts instead (secondSignal), or leave a note for the team to re-rate it.`);
  }
  const fit = v2 ? lead.fit : (b.fit ?? lead.fit);
  const signal = v2 ? lead.signal : (b.signal ?? lead.signal);
  if (fit !== lead.fit || signal !== lead.signal) {
    patch.fit = fit;
    patch.signal = signal;
    patch.score = fit + signal;
    if (fit !== lead.fit) changed.push("fit");
    if (signal !== lead.signal) changed.push("signal");
  }

  // A new email, company or website can put the lead on the never-email list.
  if (patch.email || patch.company !== undefined || patch.website !== undefined) {
    const blocked = await suppressionReason({
      email: patch.email ?? lead.email,
      website: patch.website ?? lead.website,
      company: patch.company ?? lead.company,
    });
    if (blocked) warnings.push(`This lead is on the never-email list (${blocked}); drafts to it will be skipped.`);
  }

  if (Object.keys(patch).length) {
    await db.update(schema.leads).set(patch).where(eq(schema.leads.id, id));
    await db.insert(schema.leadEvents).values({ leadId: id, type: "edit", body: `Updated ${changed.join(", ")}.`, actor: ACTOR });
  }
  if (status && status !== lead.status) await setLeadStatus(id, status, ACTOR);
  else if (status) warnings.push(`Status was already "${status}".`);
  if (b.note) await addLeadNote(id, b.note, ACTOR);
  let rescored: string | undefined;
  if (b.secondSignal && lead.side === "client") {
    const facts = storedFacts(lead);
    if (facts) {
      const fresh = await db.query.leads.findFirst({ where: eq(schema.leads.id, id) });
      await addLeadNote(id, `Second signal: "${b.secondSignal.quote}" (${b.secondSignal.link})`, ACTOR);
      const r = await applyScore(fresh!, { ...facts, stackedQuote: b.secondSignal.quote }, { actor: ACTOR, stacked: true });
      rescored = r.score.why;
    } else {
      warnings.push("secondSignal needs a lead scored by the v2 rules; it was saved as a note only.");
      await addLeadNote(id, `Second signal: "${b.secondSignal.quote}" (${b.secondSignal.link})`, ACTOR);
    }
  }

  const updated = await db.query.leads.findFirst({ where: eq(schema.leads.id, id) });
  return NextResponse.json({ ok: true, lead: updated, changed, ...(rescored ? { rescored } : {}), ...(warnings.length ? { warnings } : {}) });
}
