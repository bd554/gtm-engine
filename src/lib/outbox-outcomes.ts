/**
 * What happens after an Outbox email went out: the person replied, opted out,
 * or the address bounced. Shared by the Outbox buttons (server actions) and
 * Claude's POST /api/agent/outbox/:id, so both do exactly the same thing to
 * the Outbox row, the other drafts to that person, the Contacted list, the
 * never-email list and the lead's status and timeline.
 *
 * Callers check permission (or the API key) and the row's current status
 * first; `OUTCOME_FROM` says which statuses each outcome applies to.
 */
import "server-only";
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { OutboxItem } from "@/db/schema";
import { todayIST, toYmd } from "./dates";
import { normEmail } from "./format";
import { addLeadNote, setLeadStatus } from "./leads";
import { stageIndex, type Side } from "./vocab";

export const OUTBOX_OUTCOMES = ["Replied", "Opted out", "Bounced"] as const;
export type OutboxOutcome = (typeof OUTBOX_OUTCOMES)[number];

/** The Outbox statuses each outcome can be set from. */
export const OUTCOME_FROM: Record<OutboxOutcome, readonly string[]> = {
  Replied: ["Sent"],
  "Opted out": ["Sent", "Replied"],
  Bounced: ["Sent"],
};

/** Outbox rows for the same person: same lead, or same address. */
export function samePerson(item: OutboxItem): SQL {
  const email = normEmail(item.toEmail);
  const byEmail = eq(sql`lower(${schema.outbox.toEmail})`, email || item.toEmail.toLowerCase());
  return item.leadId ? (or(eq(schema.outbox.leadId, item.leadId), byEmail) as SQL) : byEmail;
}

function sameContact(item: OutboxItem): SQL {
  const email = normEmail(item.toEmail);
  const byEmail = eq(sql`lower(${schema.contacted.email})`, email || item.toEmail.toLowerCase());
  return item.leadId ? (or(eq(schema.contacted.leadId, item.leadId), byEmail) as SQL) : byEmail;
}

/** Set the outcome on this person's Contacted rows (optionally only rows still at `onlyFrom`); add a row if there is none. */
async function setContactedOutcome(item: OutboxItem, outcome: string, onlyFrom?: string[]) {
  const db = await getDb();
  const match = sameContact(item);
  const existing = await db.query.contacted.findFirst({ where: match });
  if (!existing) {
    await db.insert(schema.contacted).values({
      side: item.side,
      company: item.company,
      person: item.name,
      email: normEmail(item.toEmail),
      contactedOn: item.sentAt ? toYmd(item.sentAt) : todayIST(),
      channel: "Email",
      outcome,
      leadId: item.leadId,
    });
    return;
  }
  await db
    .update(schema.contacted)
    .set({ outcome })
    .where(onlyFrom ? and(match, inArray(schema.contacted.outcome, onlyFrom)) : match);
}

/** Drafts still waiting for this person get skipped (they replied, opted out or bounced). */
async function skipOtherDrafts(item: OutboxItem, why: string, onlyFollowUps = false) {
  const db = await getDb();
  const conds = [samePerson(item), eq(schema.outbox.status, "Drafted")];
  if (onlyFollowUps) conds.push(inArray(schema.outbox.type, ["Follow-up 1", "Follow-up 2"]));
  await db.update(schema.outbox).set({ status: "Skipped", notes: why }).where(and(...conds));
}

function withExtra(note: string, extra: string): string {
  return extra.trim() ? `${note} ${extra.trim()}` : note;
}

/** Who marked it, for the never-email list note. */
function markedBy(actor: string): string {
  return actor.includes("@") ? `Marked in Reach out by ${actor}` : `Marked by ${actor} through the API`;
}

/** They replied: Outbox → Replied, follow-up drafts skipped, Contacted → Replied, lead → Replied (if earlier). */
export async function markOutboxReplied(item: OutboxItem, actor: string, extra = ""): Promise<void> {
  const db = await getDb();
  await db.update(schema.outbox).set({ status: "Replied" }).where(eq(schema.outbox.id, item.id));
  await skipOtherDrafts(item, "They replied", true);
  await setContactedOutcome(item, "Replied", ["No reply", ""]);

  if (!item.leadId) return;
  const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, item.leadId) });
  if (!lead) return;
  const side = lead.side as Side;
  const now = stageIndex(side, lead.status);
  const replied = stageIndex(side, "Replied");
  const note = withExtra(`Replied to the ${item.type.toLowerCase()} "${item.subject}".`, extra);
  if ((now >= 0 && now < replied) || lead.status === "Parked") await setLeadStatus(lead.id, "Replied", actor, note);
  else await db.insert(schema.leadEvents).values({ leadId: lead.id, type: "reply", body: note, actor });
  if (lead.nextStep.endsWith("if no reply")) {
    await db.update(schema.leads).set({ nextStep: "Reply to their email", nextDate: todayIST() }).where(eq(schema.leads.id, lead.id));
  }
}

/** They said no: Outbox → Opted out, never-email list, other drafts skipped, Contacted → Not interested, lead → Lost. */
export async function markOutboxOptedOut(item: OutboxItem, actor: string, extra = ""): Promise<void> {
  const db = await getDb();
  const email = normEmail(item.toEmail);
  await db.update(schema.outbox).set({ status: "Opted out" }).where(eq(schema.outbox.id, item.id));
  if (email) {
    await db
      .insert(schema.suppression)
      .values({ kind: "email", value: email, reason: "Opted out", note: markedBy(actor) })
      .onConflictDoNothing();
  }
  await skipOtherDrafts(item, "Opted out");
  await setContactedOutcome(item, "Not interested");

  if (!item.leadId) return;
  const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, item.leadId) });
  if (!lead) return;
  const note = withExtra(`Opted out of email after the ${item.type.toLowerCase()}. ${email} is on the never-email list.`, extra);
  if (lead.status !== "Lost") await setLeadStatus(lead.id, "Lost", actor, note);
  else await addLeadNote(lead.id, note, actor);
  await db.update(schema.leads).set({ nextStep: "", nextDate: null }).where(eq(schema.leads.id, lead.id));
}

/** The address bounced: Outbox → Bounced, never-email list, other drafts skipped, Contacted → Bounced; the lead keeps its stage. */
export async function markOutboxBounced(item: OutboxItem, actor: string, extra = ""): Promise<void> {
  const db = await getDb();
  const email = normEmail(item.toEmail);
  await db.update(schema.outbox).set({ status: "Bounced" }).where(eq(schema.outbox.id, item.id));
  if (email) {
    await db
      .insert(schema.suppression)
      .values({ kind: "email", value: email, reason: "Bounced", note: markedBy(actor) })
      .onConflictDoNothing();
  }
  await skipOtherDrafts(item, "Address bounced");
  await setContactedOutcome(item, "Bounced");

  if (!item.leadId) return;
  const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, item.leadId) });
  if (!lead) return;
  // A bounce means a bad address, not a "no": keep the lead's stage, mark the address and drop the email follow-up.
  await addLeadNote(
    lead.id,
    withExtra(`The ${item.type.toLowerCase()} to ${email || item.toEmail} bounced. The address is on the never-email list; try another channel.`, extra),
    actor,
  );
  await db
    .update(schema.leads)
    .set({
      emailStatus: normEmail(lead.email) === email ? "Invalid" : lead.emailStatus,
      ...(lead.nextStep.endsWith("if no reply") ? { nextStep: "", nextDate: null } : {}),
    })
    .where(eq(schema.leads.id, lead.id));
}

export async function applyOutboxOutcome(item: OutboxItem, outcome: OutboxOutcome, actor: string, extra = ""): Promise<void> {
  if (outcome === "Replied") return markOutboxReplied(item, actor, extra);
  if (outcome === "Opted out") return markOutboxOptedOut(item, actor, extra);
  return markOutboxBounced(item, actor, extra);
}
