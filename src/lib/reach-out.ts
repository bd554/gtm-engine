/**
 * How we reach each lead: every lead card carries one
 * clear tag, "Email", "LinkedIn DM", "Reply on post", "Call" or "Other".
 *
 * - Email leads get a draft in Reach out → Email; sending it from the app
 *   moves the lead to Contacted by itself.
 * - Every other lead waits in Reach out → DMs & replies until someone ticks
 *   "Done", which moves it to Contacted, records it on the never-pitch-twice
 *   list and sets a follow-up date.
 *
 * The tag is stored in leads.channel. Older values written by the morning
 * brief ("Email + LinkedIn note", "Public reply"...) are read through
 * reachOutMethod(), and an empty channel is worked out from the lead.
 */
import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Lead } from "@/db/schema";
import { addDays, todayIST } from "./dates";
import { addLeadNote, claimLead, setLeadStatus } from "./leads";
import { REACH_OUT_METHODS, reachOutMethod, type ReachOutMethod } from "./reach-out-shared";

export { REACH_OUT_METHODS, reachOutMethod, type ReachOutMethod };

/** Statuses that still need the first reach-out. */
export const TO_REACH_STATUSES = ["New", "MQL"] as const;
/** Leads below this score don't crowd the DM list (they can still be shown). */
export const DM_MIN_SCORE = 4;

/**
 * Leads for the DMs & replies tab: not reached by email, or reached by email
 * plus a note or reply ("Email + LinkedIn note"), or with an address that
 * isn't verified yet, so no email can go out (no lead may sit without a
 * message in either tab).
 */
const notEmail = sql`(
  not (${schema.leads.channel} ilike '%email%' or (${schema.leads.channel} = '' and ${schema.leads.email} <> ''))
  or ${schema.leads.channel} ~* '(linkedin|note|reply|comment)'
  or (${schema.leads.email} <> '' and ${schema.leads.emailStatus} <> 'Verified')
)`;

/**
 * Worth a DM or reply: Hot, Warm or Grow (scoring v2), or a lead
 * from before v2 at the old score. Park never shows here.
 */
const worthReaching = (minScore: number) =>
  sql`(${schema.leads.tier} in ('Hot', 'Warm', 'Grow') or (${schema.leads.tier} = '' and ${schema.leads.score} >= ${minScore}))`;

/** Leads waiting for a DM or public reply (the sidebar badge and the DM tab). */
export async function dmsWaitingCount(minScore = DM_MIN_SCORE): Promise<number> {
  try {
    const db = await getDb();
    const L = schema.leads;
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(L)
      .where(and(eq(L.side, "client"), eq(L.archived, false), inArray(L.status, [...TO_REACH_STATUSES]), worthReaching(minScore), notEmail));
    return n;
  } catch (error) {
    console.error("dmsWaitingCount database error:", error);
    return 0;
  }
}

/** The leads behind dmsWaitingCount, best first. */
export async function dmsWaiting(opts: { minScore?: number; limit?: number } = {}): Promise<Lead[]> {
  try {
    const db = await getDb();
    const L = schema.leads;
    return await db
      .select()
      .from(L)
      .where(and(eq(L.side, "client"), eq(L.archived, false), inArray(L.status, [...TO_REACH_STATUSES]), worthReaching(opts.minScore ?? DM_MIN_SCORE), notEmail))
      .orderBy(sql`${L.score} desc`, sql`${L.createdAt} desc`)
      .limit(opts.limit ?? 200);
  } catch (error) {
    console.error("dmsWaiting database error:", error);
    return [];
  }
}

/** Change how we'll reach this lead. */
export async function setReachOutMethod(leadId: number, method: ReachOutMethod, actor: string): Promise<Lead | null> {
  try {
    const db = await getDb();
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    if (!lead) return null;
    if (reachOutMethod(lead) === method && lead.channel === method) return lead;
    const [updated] = await db.update(schema.leads).set({ channel: method }).where(eq(schema.leads.id, leadId)).returning();
    await addLeadNote(leadId, `Reach out by: ${method}.`, actor);
    return updated;
  } catch (error) {
    console.error("setReachOutMethod database error:", error);
    return null;
  }
}

/**
 * "Done": we sent the DM / posted the reply / called. Moves the lead to
 * Contacted, sets a follow-up in 4 days, and records it on the
 * never-pitch-twice list (the contacted table).
 */
export async function markReachedOut(leadId: number, actor: string, note = "", opts: { method?: ReachOutMethod } = {}): Promise<Lead | null> {
  try {
    const db = await getDb();
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    if (!lead) return null;
    const method = opts.method ?? reachOutMethod(lead);
    const today = todayIST();
    const updated = await setLeadStatus(leadId, "Contacted", actor, note || `Reached out by ${method}.`);
    await claimLead(leadId, actor);
    await db
      .update(schema.leads)
      .set({
        channel: method,
        contactedOn: lead.contactedOn ?? today,
        nextStep: lead.nextStep || "Follow up if no reply",
        nextDate: lead.nextDate && lead.nextDate > today ? lead.nextDate : addDays(today, 4),
      })
      .where(eq(schema.leads.id, leadId));
    const already = await db.query.contacted.findFirst({ where: and(eq(schema.contacted.leadId, leadId), eq(schema.contacted.channel, method)) });
    if (!already) {
      await db.insert(schema.contacted).values({
        side: lead.side,
        company: lead.company,
        website: lead.website,
        person: lead.name,
        email: lead.email,
        contactedOn: today,
        channel: method,
        outcome: "No reply",
        notes: note,
        leadId,
      });
    }
    return updated;
  } catch (error) {
    console.error("markReachedOut database error:", error);
    return null;
  }
}
