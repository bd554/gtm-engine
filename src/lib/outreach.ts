/**
 * Sending Outbox emails. Only a person clicking Send in the Outbox calls this
 * (a person's approval, as the brief requires). Every rule from the brief's send
 * step is enforced here, not in the UI:
 *
 * - only rows still "Drafted";
 * - at most `outreach.dailyCap` emails per IST day (default 50);
 * - verified addresses only (setting);
 * - never to anyone on the never-email list;
 * - never a second first email to the same address (never pitch twice);
 * - the P.S. opt-out line must be in the text (setting);
 * - stop for the day after too many bounces;
 * - a plain-looking HTML email with clickable words, plus a plain-text copy; idempotency key = date + address + type.
 *
 * After sending: Outbox row → Sent (+ Resend ID), lead → Contacted with dates,
 * timeline entry, and a Contacted row for first emails (recordSent).
 *
 * By default lead emails go out from Gmail (setting
 * outreach.sendVia): "Open in Gmail" checks gmailProblem() and claims the lead,
 * the person presses Send in Gmail, and "I sent it" calls markSentFromGmail().
 */
import { emailHtml, emailText } from "./email-style";
import "server-only";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { business } from "@/config/business";
import { getDb, schema } from "@/db";
import { istDayStart, todayIST } from "./dates";
import { sendOutreachEmail } from "./email";
import { normEmail } from "./format";
import { claimLead, setLeadStatus, suppressionReason } from "./leads";
import { getSettings } from "./settings";
import { GROW_TRACK } from "./vocab";
import { gmailBody, personalizeBody, senderFor } from "./sender";

export type SendOutcome = { id: number; to: string; ok: boolean; message: string };

/** Business days to wait before a follow-up. Leads: 3 then 5. Accounts to grow: 6 then 8. */
export function followUpGap(next: "Follow-up 1" | "Follow-up 2", grow: boolean): number {
  if (grow) return next === "Follow-up 1" ? 6 : 8;
  return next === "Follow-up 1" ? 3 : 5;
}

export async function sentTodayCount(): Promise<number> {
  const db = await getDb();
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.outbox)
    .where(and(inArray(schema.outbox.status, ["Sent", "Replied", "Bounced", "Opted out"]), gte(schema.outbox.sentAt, istDayStart(todayIST()))));
  return n;
}

async function bouncesToday(): Promise<number> {
  const db = await getDb();
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.outbox)
    .where(and(eq(schema.outbox.status, "Bounced"), gte(schema.outbox.updatedAt, istDayStart(todayIST()))));
  return n;
}

/** Check one draft against the rules without sending. Returns a problem or null. */
export async function checkDraft(item: typeof schema.outbox.$inferSelect): Promise<string | null> {
  const s = await getSettings(["outreach.verifiedOnly", "outreach.requireOptOut", "outreach.optOutLine"]);
  const to = normEmail(item.toEmail);
  if (!to) return "The address doesn't look like an email.";
  if (s["outreach.verifiedOnly"] && item.emailStatus !== "Verified") return `Address is ${item.emailStatus}, not Verified.`;
  if (!item.subject.trim()) return "Subject is empty.";
  if (/\[Write one or two lines/i.test(item.body)) return "Replace the placeholder line first.";
  if (s["outreach.requireOptOut"]) {
    const line = s["outreach.optOutLine"].toLowerCase().replace(/[’']/g, "'");
    const body = item.body.toLowerCase().replace(/[’']/g, "'");
    if (!body.includes(line.slice(0, 40))) return "The P.S. opt-out line is missing.";
  }
  const blocked = await suppressionReason({ email: to, company: item.company });
  if (blocked) return `On the never-email list: ${blocked}`;
  if (item.type === "First email") {
    const db = await getDb();
    const earlier = await db.query.outbox.findFirst({
      where: and(
        eq(sql`lower(${schema.outbox.toEmail})`, to),
        eq(schema.outbox.type, "First email"),
        inArray(schema.outbox.status, ["Sent", "Replied", "Bounced", "Opted out"]),
      ),
    });
    if (earlier) return `Already got a first email on ${earlier.sentAt?.toISOString().slice(0, 10) ?? "an earlier day"}.`;
  }
  return null;
}

export async function sendOutboxItems(ids: number[], approver: string): Promise<SendOutcome[]> {
  const db = await getDb();
  if (!ids.length) return [];
  const items = await db
    .select()
    .from(schema.outbox)
    .where(and(inArray(schema.outbox.id, ids), eq(schema.outbox.status, "Drafted")));

  const s = await getSettings(["outreach.dailyCap", "outreach.maxBouncesPerDay"]);
  let room = s["outreach.dailyCap"] - (await sentTodayCount());
  const bounced = await bouncesToday();
  const results: SendOutcome[] = [];

  if (bounced > s["outreach.maxBouncesPerDay"]) {
    return items.map((i) => ({
      id: i.id,
      to: i.toEmail,
      ok: false,
      message: `Sending is paused today: ${bounced} emails bounced (limit ${s["outreach.maxBouncesPerDay"]}).`,
    }));
  }

  const today = todayIST();
  // Everyone sends as themselves: their address, name, title and booking link.
  const sender = await senderFor(approver);
  for (const item of items) {
    if (room <= 0) {
      results.push({ id: item.id, to: item.toEmail, ok: false, message: `Daily limit of ${s["outreach.dailyCap"]} reached.` });
      continue;
    }
    const problem = await checkDraft(item);
    if (problem) {
      await db.update(schema.outbox).set({ error: problem }).where(eq(schema.outbox.id, item.id));
      results.push({ id: item.id, to: item.toEmail, ok: false, message: problem });
      continue;
    }
    const to = normEmail(item.toEmail);
    const body = personalizeBody(item.body, sender);
    const sent = await sendOutreachEmail({
      to,
      subject: item.subject.trim(),
      text: emailText(body),
      html: emailHtml(body, { font: true, signName: sender.first || business.sender.firstName }),
      from: sender.from,
      replyTo: sender.replyTo,
      side: item.side === "freelancer" ? "freelancer" : "client",
      idempotencyKey: `${today}:${to}:${item.type}`.slice(0, 256),
    });
    if (!sent.ok) {
      await db.update(schema.outbox).set({ error: sent.error }).where(eq(schema.outbox.id, item.id));
      results.push({ id: item.id, to, ok: false, message: sent.error });
      continue;
    }
    room -= 1;
    await recordSent(item, { body, approver, via: "resend", resendId: sent.id });
    results.push({ id: item.id, to, ok: true, message: "Sent" });
  }
  return results;
}

/**
 * Everything that happens once an email has gone out, whichever way it went
 * (Resend from here, or by hand from Gmail): Outbox row → Sent, lead →
 * Contacted with its follow-up dates, timeline entry, the lead's owner, and a
 * Contacted row for first emails. Only a row still "Drafted" is recorded, so a
 * double click records it once. Returns false when it was already recorded.
 */
export async function recordSent(
  item: typeof schema.outbox.$inferSelect,
  { body, approver, via, resendId, sentAt }: { body: string; approver: string; via: "resend" | "gmail"; resendId: string | null; sentAt?: Date },
): Promise<boolean> {
  const db = await getDb();
  const today = todayIST();
  const to = normEmail(item.toEmail);
  const done = await db
    .update(schema.outbox)
    .set({ status: "Sent", sentAt: sentAt ?? new Date(), resendId, sentVia: via, approvedBy: approver, error: null, ...(body !== item.body ? { body } : {}) })
    .where(and(eq(schema.outbox.id, item.id), eq(schema.outbox.status, "Drafted")))
    .returning({ id: schema.outbox.id });
  if (!done.length) return false;

  if (item.leadId) {
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, item.leadId) });
    if (lead) {
      const early = lead.side === "client" ? ["New", "MQL"] : ["Found"];
      if (early.includes(lead.status)) await setLeadStatus(lead.id, "Contacted", approver, `${item.type} sent by email${via === "gmail" ? " from Gmail" : ""}.`);
      // Clients get two follow-ups, freelancers one. After the last one, the
      // follow-up step is cleared so the lead leaves "follow-ups due".
      const next =
        item.type === "First email" ? "Follow-up 1" : item.type === "Follow-up 1" && lead.side === "client" ? "Follow-up 2" : "";
      const lastInChain = !next && item.type !== "Reply" && (lead.nextStep === "" || lead.nextStep.endsWith("if no reply"));
      await db
        .update(schema.leads)
        .set({
          contactedOn: lead.contactedOn ?? today,
          channel: lead.channel || "Email",
          nextStep: next ? `${next} if no reply` : lastInChain ? "" : lead.nextStep,
          // Accounts to grow get a slower, 3-touch sequence over about three weeks.
          nextDate: next ? addBusinessDays(today, followUpGap(next, lead.track === GROW_TRACK)) : lastInChain ? null : lead.nextDate,
        })
        .where(eq(schema.leads.id, lead.id));
      await db.insert(schema.leadEvents).values({
        leadId: lead.id,
        type: "email_sent",
        body: `${item.type}${via === "gmail" ? " sent from Gmail" : ""}: "${item.subject}"`,
        actor: approver,
      });
      await claimLead(lead.id, approver);
    }
  }
  if (item.type === "First email") {
    await db.insert(schema.contacted).values({
      side: item.side,
      company: item.company,
      person: item.name,
      email: to,
      contactedOn: today,
      channel: "Email",
      outcome: "No reply",
      leadId: item.leadId,
    });
  }
  return true;
}

/**
 * Sending from Gmail: can this draft be opened in Gmail now?
 * The same rules as Send (checkDraft), plus today's limit and the bounce
 * pause. Returns a problem in plain words, or null.
 */
export async function gmailProblem(item: typeof schema.outbox.$inferSelect): Promise<string | null> {
  if (item.status !== "Drafted") return `It's ${item.status}, not a draft any more.`;
  const s = await getSettings(["outreach.dailyCap", "outreach.maxBouncesPerDay"]);
  if ((await sentTodayCount()) >= s["outreach.dailyCap"]) return `Today's limit of ${s["outreach.dailyCap"]} emails is used up. Send it tomorrow.`;
  const bounced = await bouncesToday();
  if (bounced > s["outreach.maxBouncesPerDay"]) return `Sending is paused today: ${bounced} emails bounced (limit ${s["outreach.maxBouncesPerDay"]}).`;
  return checkDraft(item);
}

/** "I sent it": the person sent this draft from their Gmail. Records it as theirs, the way it went out. */
export async function markSentFromGmail(item: typeof schema.outbox.$inferSelect, approver: string): Promise<SendOutcome> {
  const to = normEmail(item.toEmail);
  if (item.status !== "Drafted") return { id: item.id, to, ok: false, message: `It's already ${item.status}.` };
  const sender = await senderFor(approver);
  const ok = await recordSent(item, { body: gmailBody(item.body, sender), approver, via: "gmail", resendId: null });
  return { id: item.id, to, ok, message: ok ? "Marked as sent" : "Someone already marked it." };
}

/** Monday-Friday arithmetic for follow-up dates. */
function addBusinessDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) left -= 1;
  }
  return d.toISOString().slice(0, 10);
}
