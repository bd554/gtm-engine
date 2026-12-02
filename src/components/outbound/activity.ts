/**
 * The small trail that lets three people share Reach out without stepping on
 * each other. There is no "editing by" column, so these live on the lead's
 * timeline (lead_events), where they also make sense to a reader:
 * - "Edited the first email draft." when someone saves a draft;
 * - "Picked this up to reach out by LinkedIn DM." when someone copies a DM or opens the post;
 * - the status change to Contacted says who sent or pressed Done.
 * Repeats by the same person within a short window are not logged again.
 */
import "server-only";
import { and, desc, eq, gte, inArray, like } from "drizzle-orm";
import { getDb, schema } from "@/db";

export type Mark = { actor: string; at: Date };

const EDIT_LIKE = "Edited the % draft.";
const CLAIM_LIKE = "Picked this up to reach out by %.";

/** How long a copied DM counts as "someone is on it". */
export const CLAIM_HOURS = 12;
/** How long an edit counts as "someone is working on this draft". */
export const EDITING_MINUTES = 20;

/** True when `at` was less than `minutes` ago. */
export function within(at: Date, minutes: number): boolean {
  return Date.now() - at.getTime() < minutes * 60_000;
}

export function editNote(type: string): string {
  return `Edited the ${type.toLowerCase()} draft.`;
}

export function claimNote(method: string): string {
  return `Picked this up to reach out by ${method}.`;
}

async function latestBy(leadIds: number[], where: ReturnType<typeof and>): Promise<Map<number, Mark>> {
  const out = new Map<number, Mark>();
  if (!leadIds.length) return out;
  const db = await getDb();
  const E = schema.leadEvents;
  const rows = await db
    .select({ leadId: E.leadId, actor: E.actor, at: E.createdAt })
    .from(E)
    .where(and(inArray(E.leadId, leadIds), where))
    .orderBy(desc(E.createdAt))
    .limit(1000);
  for (const r of rows) if (!out.has(r.leadId)) out.set(r.leadId, { actor: r.actor, at: r.at });
  return out;
}

/** The last draft edit per lead (any time; callers compare with the draft's age). */
export function lastEdits(leadIds: number[]): Promise<Map<number, Mark>> {
  const E = schema.leadEvents;
  return latestBy(leadIds, and(eq(E.type, "edit"), like(E.body, EDIT_LIKE)));
}

/** Who picked up each DM (copied it or opened the post) in the last CLAIM_HOURS. */
export function dmClaims(leadIds: number[]): Promise<Map<number, Mark>> {
  const E = schema.leadEvents;
  return latestBy(leadIds, and(eq(E.type, "note"), like(E.body, CLAIM_LIKE), gte(E.createdAt, new Date(Date.now() - CLAIM_HOURS * 3_600_000))));
}

/** Who moved each lead to Contacted (the latest time). */
export function contactedBy(leadIds: number[]): Promise<Map<number, Mark>> {
  const E = schema.leadEvents;
  return latestBy(leadIds, eq(E.toStatus, "Contacted"));
}

/** Add a timeline line unless this person logged the same kind of line in the last `minutes`. */
async function logOnce(leadId: number, type: "edit" | "note", body: string, pattern: string, actor: string, minutes: number): Promise<void> {
  const db = await getDb();
  const E = schema.leadEvents;
  const recent = await db.query.leadEvents.findFirst({
    where: and(eq(E.leadId, leadId), eq(E.type, type), eq(E.actor, actor), like(E.body, pattern), gte(E.createdAt, new Date(Date.now() - minutes * 60_000))),
    columns: { id: true },
  });
  if (!recent) await db.insert(E).values({ leadId, type, body, actor });
}

export function logDraftEdit(leadId: number, type: string, actor: string): Promise<void> {
  return logOnce(leadId, "edit", editNote(type), EDIT_LIKE, actor, EDITING_MINUTES);
}

export function logDmClaim(leadId: number, method: string, actor: string): Promise<void> {
  return logOnce(leadId, "note", claimNote(method), CLAIM_LIKE, actor, 120);
}
