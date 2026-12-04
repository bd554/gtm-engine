"use server";

/**
 * Server actions for Reach out (was the Outbox): email drafts, sending,
 * what happened after sending (replied, opted out, bounced, follow-ups),
 * the Sent list's outcomes and the never-email list.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { business } from "@/config/business";
import { getDb, schema } from "@/db";
import type { OutboxItem } from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { todayIST } from "@/lib/dates";
import { fstr, normEmail, optInt } from "@/lib/format";
import { SENT_STATUSES } from "@/lib/funnel";
import { addLeadNote, setLeadOwner, setLeadStatus } from "@/lib/leads";
import { markOutboxBounced, markOutboxOptedOut, markOutboxReplied, OUTCOME_FROM, samePerson } from "@/lib/outbox-outcomes";
import { gmailProblem, markSentFromGmail, sendOutboxItems } from "@/lib/outreach";
import { emailHtml, emailText } from "@/lib/email-style";
import { userIdByEmail } from "@/lib/people";
import { gmailBody, senderFor } from "@/lib/sender";
import { deleteGmailDraft, gmailConfigured, gmailConnection, gmailDraftUrl, removeGmailConnection, writeGmailDraft } from "@/lib/gmail";
import { markReachedOut, reachOutMethod, TO_REACH_STATUSES } from "@/lib/reach-out";
import { heldByOther, holdersFor, takeOverLead } from "@/lib/claims";
import { REACH_OUT_METHODS } from "@/lib/reach-out-shared";
import { getSetting } from "@/lib/settings";
import { CONTACT_OUTCOMES, isWon, stageIndex, type Side } from "@/lib/vocab";
import { lastEdits, logDmClaim, logDraftEdit } from "./activity";
import { userNames, who } from "./people";
import { ADDED_BY_HAND, FOLLOW_UP_PLACEHOLDER, goneText, hasPlaceholder, neediness, nextFollowUp, verifiedByLead } from "./rules";
import type { ActionResult, DraftValues, GmailOpenResult, SaveDraftResult, SendState } from "./types";

/** Every page shows some of this (sidebar badges, Today, Leads, Outbound), so refresh them all. */
function refresh() {
  revalidatePath("/", "layout");
}

async function findItem(fd: FormData): Promise<OutboxItem | null> {
  const id = optInt(fd.get("id"));
  if (!id || id < 1) return null;
  try {
    const db = await getDb();
    return (await db.query.outbox.findFirst({ where: eq(schema.outbox.id, id) })) ?? null;
  } catch (error) {
    console.error("findItem database error:", error);
    return null;
  }
}

function pick<T extends string>(v: string, list: readonly T[]): T | null {
  return (list as readonly string[]).includes(v) ? (v as T) : null;
}

/* ------------------------------------------------------------------ */
/* Drafts                                                              */
/* ------------------------------------------------------------------ */

/** Line breaks arrive as CRLF from a form; compare text without them. */
function sameText(a: string, b: string): boolean {
  return a.replace(/\r\n?/g, "\n").trim() === b.replace(/\r\n?/g, "\n").trim();
}

/**
 * Save the open draft. `base*` are the To / Subject / Email the person started
 * from: if someone else changed the draft since, nothing is saved and both
 * versions come back so the person can pick one (`force=1` saves this person's version anyway).
 */
export async function saveDraft(fd: FormData): Promise<SaveDraftResult> {
  return saveDraftNow(fd, { revalidate: true });
}

/** saveDraft without the page rebuild, for Open in Gmail (the browser refreshes after Gmail opens). */
async function saveDraftNow(fd: FormData, { revalidate }: { revalidate: boolean }): Promise<SaveDraftResult> {
  const user = await requirePermission("outbox.send");
  const item = await findItem(fd);
  if (!item || item.status !== "Drafted") {
    return { ok: false, gone: true, message: `${goneText(item, await userNames(), user.email)} Your edits weren't saved.` };
  }

  const toEmail = normEmail(fstr(fd.get("toEmail")).slice(0, 200));
  const subject = fstr(fd.get("subject")).replace(/\s+/g, " ").slice(0, 200);
  const body = String(fd.get("body") ?? "").replace(/\r\n/g, "\n").trim().slice(0, 10000);
  if (!toEmail) return { ok: false, message: "That address doesn't look like an email." };
  if (!subject) return { ok: false, message: "Add a subject." };
  if (!body) return { ok: false, message: "The email is empty." };

  let db;
  try {
    db = await getDb();
  } catch (error) {
    console.error("saveDraftNow database error:", error);
    return { ok: false, message: "Couldn't connect to database. Try again." };
  }
  const changedByOthers =
    fd.get("force") !== "1" &&
    fd.has("baseBody") &&
    !(sameText(item.toEmail, fstr(fd.get("baseToEmail"))) && sameText(item.subject, fstr(fd.get("baseSubject"))) && sameText(item.body, String(fd.get("baseBody") ?? "")));
  if (changedByOthers) {
    const edit = item.leadId ? (await lastEdits([item.leadId])).get(item.leadId) : undefined;
    const name = edit && edit.actor !== user.email ? who(edit.actor, await userNames()) : "";
    return {
      ok: false,
      conflict: true,
      message: `${name || "Someone else"} changed this draft while you were editing it. Your edits aren't saved yet.`,
      current: { toEmail: item.toEmail, subject: item.subject, body: item.body },
    };
  }

  const lead = item.leadId ? await db.query.leads.findFirst({ where: eq(schema.leads.id, item.leadId) }) : null;
  let emailStatus = item.emailStatus;
  if (toEmail !== normEmail(item.toEmail)) emailStatus = lead && normEmail(lead.email) === toEmail && lead.emailStatus !== "None" ? lead.emailStatus : "Unverified";
  if (verifiedByLead({ ...item, toEmail, emailStatus }, lead)) emailStatus = "Verified";

  const unchanged = toEmail === item.toEmail && subject === item.subject && body === item.body && emailStatus === item.emailStatus;
  if (!unchanged) {
    try {
      await db.update(schema.outbox).set({ toEmail, subject, body, emailStatus, error: null }).where(eq(schema.outbox.id, item.id));
      if (item.leadId) await logDraftEdit(item.leadId, item.type, user.email);
      if (revalidate) revalidatePath("/reach-out");
    } catch (error) {
      console.error("saveDraftNow update error:", error);
      return { ok: false, message: "Couldn't save. Try again." };
    }
  }
  return {
    ok: true,
    message: emailStatus !== item.emailStatus ? `Saved. The address is now ${emailStatus}.` : "Saved.",
    saved: { toEmail, subject, body },
  };
}

export async function skipDraft(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("outbox.send");
  const item = await findItem(fd);
  if (!item || item.status !== "Drafted") return { ok: false, message: "Draft no longer exists." };
  try {
    const db = await getDb();
    await db.update(schema.outbox).set({ status: "Skipped", notes: `Skipped by ${user.email}`, gmailDraftId: null, gmailThreadId: null }).where(eq(schema.outbox.id, item.id));
    if (item.leadId) await addLeadNote(item.leadId, `Skipped the ${item.type.toLowerCase()} draft "${item.subject}".`, user.email);
    await dropGmailDraft(item);
    refresh();
    return { ok: true, message: "Draft skipped." };
  } catch (error) {
    console.error("skipDraft database error:", error);
    return { ok: false, message: "Couldn't skip. Try again." };
  }
}

/** The Gmail draft written for this email, if any, goes too (best effort). */
async function dropGmailDraft(item: OutboxItem): Promise<void> {
  if (!item.gmailDraftId || !item.gmailOpenedBy) return;
  await deleteGmailDraft((await senderFor(item.gmailOpenedBy)).address, item.gmailDraftId).catch(() => undefined);
}

export async function deleteDraft(fd: FormData): Promise<void> {
  const user = await requirePermission("outbox.send");
  const item = await findItem(fd);
  if (!item || !(item.status === "Drafted" || item.status === "Skipped")) return;
  try {
    const db = await getDb();
    await db.delete(schema.outbox).where(eq(schema.outbox.id, item.id));
    if (item.leadId) await addLeadNote(item.leadId, `Deleted the ${item.type.toLowerCase()} draft "${item.subject}".`, user.email);
    await dropGmailDraft(item);
    refresh();
  } catch (error) {
    console.error("deleteDraft database error:", error);
  }
}

export async function backToDrafts(fd: FormData): Promise<void> {
  const user = await requirePermission("outbox.send");
  const item = await findItem(fd);
  if (!item || item.status !== "Skipped") {
    refresh();
    redirect("/reach-out");
    return;
  }
  try {
    const db = await getDb();
    await db.update(schema.outbox).set({ status: "Drafted", notes: "" }).where(eq(schema.outbox.id, item.id));
  } catch (error) {
    console.error("backToDrafts database error:", error);
  }
  refresh();
  redirect(item ? `/reach-out?draft=${item.id}` : "/reach-out");
}

/* ------------------------------------------------------------------ */
/* Sending: the only thing that sends                                  */
/* ------------------------------------------------------------------ */

/** Send these drafts (one Send, or "Send all ready"). sendOutboxItems re-checks every rule. */
export async function sendDrafts(rawIds: unknown): Promise<SendState> {
  const user = await requirePermission("outbox.send");
  const at = Date.now();
  const ids = Array.isArray(rawIds)
    ? [...new Set(rawIds.map((v) => Number(v)))].filter((n) => Number.isInteger(n) && n > 0 && n < 2_147_483_647).slice(0, 200)
    : [];
  if (!ids.length) return { at, results: [], message: "Nothing was selected." };

  let db;
  try {
    db = await getDb();
  } catch (error) {
    console.error("sendDrafts database error:", error);
    return { at, results: [], message: "Couldn't connect to database. Try again." };
  }

  const rows = await db.select().from(schema.outbox).where(inArray(schema.outbox.id, ids));

  // An address verified on the lead's page counts for its waiting drafts too.
  const leadIds = [...new Set(rows.map((r) => r.leadId).filter((x): x is number => Boolean(x)))];
  const leads = leadIds.length ? await db.select().from(schema.leads).where(inArray(schema.leads.id, leadIds)) : [];
  for (const r of rows) {
    if (r.status === "Drafted" && verifiedByLead(r, leads.find((l) => l.id === r.leadId))) {
      try {
        await db.update(schema.outbox).set({ emailStatus: "Verified" }).where(eq(schema.outbox.id, r.id));
      } catch (error) {
        console.error("sendDrafts verify update error:", error);
      }
    }
  }

  // Never sent: follow-ups still holding the placeholder line, and needy lines ("If this isn't relevant…").
  let optOutRequired = false;
  try {
    optOutRequired = await getSetting("outreach.requireOptOut");
  } catch (error) {
    console.error("sendDrafts getSetting error:", error);
  }
  const held = new Map<number, string>();
  for (const r of rows) {
    if (r.status !== "Drafted") continue;
    if (hasPlaceholder(r.body)) held.set(r.id, "Not sent: replace the placeholder line first.");
    else if (!optOutRequired && neediness(r.body)) held.set(r.id, `Not sent: take out "${neediness(r.body)}" first.`);
  }
  // The claim lock: a teammate's lead is never sent from someone else's Send.
  const lockLeads = leads.filter((l) => rows.some((r) => r.leadId === l.id && r.status === "Drafted"));
  let holders: Map<number, { name: string }> = new Map();
  try {
    holders = await holdersFor(lockLeads, user.email);
  } catch (error) {
    console.error("sendDrafts holdersFor error:", error);
  }
  for (const r of rows) {
    const h = r.leadId ? holders.get(r.leadId) : undefined;
    if (h && r.status === "Drafted" && !held.has(r.id)) held.set(r.id, `Not sent: ${h.name} is on this lead. Take it over first.`);
  }
  const outcomes = await sendOutboxItems(
    ids.filter((id) => !held.has(id)),
    user.email,
  );

  const seen = new Set(outcomes.map((o) => o.id));
  const extra = rows
    .filter((r) => !seen.has(r.id))
    .map((r) => ({
      id: r.id,
      to: r.toEmail,
      ok: false,
      message: held.get(r.id) ?? `Not sent: it's ${r.status}, not a draft any more.`,
    }));
  const order = new Map(ids.map((id, i) => [id, i]));
  const results = [...outcomes, ...extra].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  refresh();
  return { at, results };
}

/* ------------------------------------------------------------------ */
/* Sending from Gmail                                                 */
/* ------------------------------------------------------------------ */

/**
 * "Open in Gmail", part one of two: save the edits, check the draft against
 * every sending rule and the claim lock, and make the person who clicked the
 * lead's owner (so the others see it's theirs). Returns the email as it goes
 * out (their sign-off and page link) for the clipboard and the Gmail window.
 * Nothing is sent: the person presses Send in Gmail, then "I sent it".
 */
export async function openInGmail(fd: FormData): Promise<GmailOpenResult> {
  const user = await requirePermission("outbox.send");
  let saved: DraftValues | undefined;
  if (fd.has("body")) {
    const r = await saveDraftNow(fd, { revalidate: false });
    if (!r?.ok) return { ok: false, message: r?.message ?? "Couldn't save. Reload the page.", conflict: r?.conflict, current: r?.current, gone: r?.gone };
    saved = r.saved;
  }

  const item = await findItem(fd);
  if (!item || item.status !== "Drafted") return { ok: false, gone: true, message: goneText(item, await userNames(), user.email) };

  let db;
  try {
    db = await getDb();
  } catch (error) {
    console.error("openInGmail database error:", error);
    return { ok: false, message: "Couldn't connect to database. Try again." };
  }

  const lead = item.leadId ? await db.query.leads.findFirst({ where: eq(schema.leads.id, item.leadId) }) : null;

  let draft = item;
  if (verifiedByLead(item, lead)) {
    try {
      await db.update(schema.outbox).set({ emailStatus: "Verified" }).where(eq(schema.outbox.id, item.id));
      draft = { ...item, emailStatus: "Verified" };
    } catch (error) {
      console.error("openInGmail verify update error:", error);
    }
  }
  if (hasPlaceholder(draft.body)) return { ok: false, message: "Replace the placeholder line first." };
  if (!(await getSetting("outreach.requireOptOut")) && neediness(draft.body)) return { ok: false, message: `Take out "${neediness(draft.body)}" first.` };
  if (lead) {
    const holder = await heldByOther(lead, user.email);
    if (holder) return { ok: false, message: `${holder.name} is on this lead. Take it over first.` };
  }
  let problem: string | null | undefined;
  try {
    problem = await gmailProblem(draft);
  } catch (error) {
    console.error("openInGmail gmailProblem error:", error);
    problem = "Couldn't check the draft. Try again later.";
  }
  if (problem) {
    try {
      await db.update(schema.outbox).set({ error: problem }).where(eq(schema.outbox.id, item.id));
    } catch (error) {
      console.error("openInGmail error update error:", error);
    }
    return { ok: false, message: problem };
  }

  // The claim: whoever opens it in Gmail owns the lead from now on. This
  // bookkeeping runs alongside the Gmail draft below, not before it.
  const again = item.gmailOpenedBy === user.email && item.gmailOpenedAt;
  const claim = (async () => {
    const me = await userIdByEmail(user.email);
    await Promise.all([
      lead && me && lead.ownerUserId !== me ? setLeadOwner(lead.id, me, user.email) : null,
      db.update(schema.outbox).set({ gmailOpenedAt: new Date(), gmailOpenedBy: user.email, error: null }).where(eq(schema.outbox.id, item.id)),
    ]);
    if (lead && !again) await addLeadNote(lead.id, `Opened the ${item.type.toLowerCase()} in Gmail to send it.`, user.email);
  })();
  claim.catch(() => undefined); // handled below (await claim); this only stops an early failure counting as unhandled

  const sender = await senderFor(user.email);
  const body = gmailBody(draft.body, sender);
  const to = normEmail(draft.toEmail);
  const subject = draft.subject.trim();
  const html = emailHtml(body, { signName: sender.first || business.sender.firstName });
  const text = emailText(body);

  // Connect Gmail: write the draft straight into their Gmail, formatted, and open it there.
  let url: string | undefined;
  let warning: string | undefined;
  if (gmailConfigured() && (await gmailConnection(sender.address))) {
    // A draft someone else wrote for this email (before a take-over) goes; their own one is updated.
    const mine = item.gmailOpenedBy?.toLowerCase() === user.email.toLowerCase();
    let w: { ok: boolean; error?: string; messageId?: string; draftId?: string; threadId?: string } = { ok: false };
    try {
      w = await writeGmailDraft(sender.address, { from: sender.from, to, subject, text, html }, mine ? item.gmailDraftId : null);
    } catch (error) {
      console.error("openInGmail writeGmailDraft error:", error);
      w.error = "Couldn't write to Gmail. Try again.";
    }
    if (w.ok) {
      if (w.messageId) url = gmailDraftUrl(sender.address, w.messageId);
      await claim;
      try {
        await db.update(schema.outbox).set({ gmailDraftId: w.draftId, gmailThreadId: w.threadId }).where(eq(schema.outbox.id, item.id));
      } catch (error) {
        console.error("openInGmail update error:", error);
      }
    } else {
      warning = `Couldn't write the draft into your Gmail (${w.error}). It opened as a new email with the text filled in instead.`;
    }
  }
  await claim;
  // No page rebuild here: the browser refreshes the page itself once Gmail is
  // on its way, so the rebuild no longer holds up the Gmail tab.
  return { ok: true, mode: url ? "draft" : "paste", url, warning, to, subject, html, text, account: sender.address, saved };
}

/** "Disconnect Gmail": the engine forgets its access (and asks Google to revoke it). */
export async function disconnectGmail(): Promise<void> {
  const user = await requirePermission("outbox.send");
  try {
    await removeGmailConnection((await senderFor(user.email)).address);
  } catch (error) {
    console.error("disconnectGmail error:", error);
  }
  revalidatePath("/reach-out");
}

/** "I sent it", part two: the person sent it from Gmail, so record it as sent (status, follow-ups, timeline). */
export async function sentFromGmail(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("outbox.send");
  const item = await findItem(fd);
  if (!item || item.status !== "Drafted") return { ok: false, message: goneText(item, await userNames(), user.email) };
  if (item.leadId) {
    try {
      const db = await getDb();
      const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, item.leadId) });
      const holder = lead ? await heldByOther(lead, user.email) : null;
      if (holder) return { ok: false, message: `${holder.name} is on this lead now. Check with them before marking it sent.` };
    } catch (error) {
      console.error("sentFromGmail lead check error:", error);
    }
  }
  const out = await markSentFromGmail(item, user.email);
  refresh();
  return { ok: out.ok, message: out.message };
}

/* ------------------------------------------------------------------ */
/* After sending: replies, opt-outs, bounces, follow-ups               */
/* ------------------------------------------------------------------ */

export async function markReplied(fd: FormData): Promise<void> {
  const user = await requirePermission("outbox.send");
  const item = await findItem(fd);
  if (!item || !OUTCOME_FROM.Replied.includes(item.status)) redirect("/reach-out?tab=sent");
  try {
    await markOutboxReplied(item, user.email);
  } catch (error) {
    console.error("markReplied error:", error);
  }
  refresh();
  redirect("/reach-out?tab=sent&notice=replied");
}

export async function markOptedOut(fd: FormData): Promise<void> {
  const user = await requirePermission("outbox.send");
  const item = await findItem(fd);
  if (!item || !OUTCOME_FROM["Opted out"].includes(item.status)) redirect("/reach-out?tab=sent");
  try {
    await markOutboxOptedOut(item, user.email);
  } catch (error) {
    console.error("markOptedOut error:", error);
  }
  refresh();
  redirect("/reach-out?tab=sent&notice=optedout");
}

export async function markBounced(fd: FormData): Promise<void> {
  const user = await requirePermission("outbox.send");
  const item = await findItem(fd);
  if (!item || !OUTCOME_FROM.Bounced.includes(item.status)) redirect("/reach-out?tab=sent");
  try {
    await markOutboxBounced(item, user.email);
  } catch (error) {
    console.error("markBounced error:", error);
  }
  refresh();
  redirect("/reach-out?tab=sent&notice=bounced");
}

export async function writeFollowUp(fd: FormData): Promise<void> {
  const user = await requirePermission("outbox.send");
  const item = await findItem(fd);
  if (!item || item.status !== "Sent") redirect("/reach-out?tab=sent");

  let db;
  try {
    db = await getDb();
  } catch (error) {
    console.error("writeFollowUp database error:", error);
    redirect("/reach-out?tab=sent&notice=error");
    return;
  }

  const rows = await db.select().from(schema.outbox).where(samePerson(item));
  const waiting = rows.find((r) => r.status === "Drafted");
  if (waiting) redirect(`/reach-out?draft=${waiting.id}&notice=followup-exists`);
  if (rows.some((r) => r.status === "Replied" || r.status === "Opted out" || r.status === "Bounced")) redirect("/reach-out?tab=sent&notice=followup-stop");
  const sentTypes = rows.filter((r) => (SENT_STATUSES as readonly string[]).includes(r.status)).map((r) => r.type);
  const type = nextFollowUp(sentTypes);
  if (!type) redirect("/reach-out?tab=sent&notice=followup-none");

  const lead = item.leadId ? await db.query.leads.findFirst({ where: eq(schema.leads.id, item.leadId) }) : null;
  const firstName = item.name.trim().split(/\s+/)[0] || "there";
  const subject = /^re:/i.test(item.subject.trim()) ? item.subject.trim() : `Re: ${item.subject.trim()}`;
  const body = `Hey ${firstName},\n\n${FOLLOW_UP_PLACEHOLDER}\n\n${business.sender.firstName}`;

  let created: { id: number } | undefined;
  try {
    [created] = await db
      .insert(schema.outbox)
      .values({
        leadId: item.leadId,
        side: item.side,
        name: item.name,
        company: item.company,
        toEmail: normEmail(item.toEmail) || item.toEmail,
        emailStatus: lead && normEmail(lead.email) === normEmail(item.toEmail) ? lead.emailStatus : item.emailStatus,
        type,
        subject: subject.slice(0, 200),
        body,
        status: "Drafted",
        draftedOn: todayIST(),
        notes: `Follow-up started by ${user.email}`,
      })
      .returning({ id: schema.outbox.id });
  } catch (error) {
    console.error("writeFollowUp insert error:", error);
    redirect("/reach-out?tab=sent&notice=error");
    return;
  }
  refresh();
  redirect(`/reach-out?draft=${created.id}&notice=followup`);
}

/* ------------------------------------------------------------------ */
/* Sent list: outcomes of DMs, replies on posts and calls              */
/* ------------------------------------------------------------------ */

/** Contacted outcome → the lead status it means (the lead only ever moves forward). */
const OUTCOME_STATUS: Record<string, string> = {
  Replied: "Replied",
  "Call booked": "Call booked",
  Won: "Won",
  "Not interested": "Lost",
};

export async function setContactOutcome(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const id = optInt(fd.get("id"));
  const outcome = pick(fstr(fd.get("outcome")), CONTACT_OUTCOMES);
  if (!id || id < 1 || !outcome) return;

  let db;
  try {
    db = await getDb();
  } catch (error) {
    console.error("setContactOutcome database error:", error);
    refresh();
    return;
  }

  const row = await db.query.contacted.findFirst({ where: eq(schema.contacted.id, id) });
  if (!row || row.outcome === outcome) return;
  try {
    await db.update(schema.contacted).set({ outcome }).where(eq(schema.contacted.id, id));
  } catch (error) {
    console.error("setContactOutcome update error:", error);
    refresh();
    return;
  }

  const target = OUTCOME_STATUS[outcome];
  const lead = row.leadId && target ? (await db.query.leads.findFirst({ where: eq(schema.leads.id, row.leadId) })) ?? null : null;
  if (lead && target) {
    const side = lead.side as Side;
    const note = `${row.channel || "Reach out"}: marked ${outcome.toLowerCase()} in Reach out.`;
    if (target === "Lost") {
      if (!isWon(side, lead.status) && lead.status !== "Lost") {
        try {
          await setLeadStatus(lead.id, "Lost", user.email, note);
          await db.update(schema.leads).set({ nextStep: "", nextDate: null }).where(eq(schema.leads.id, lead.id));
        } catch (error) {
          console.error("setContactOutcome Lost update error:", error);
        }
      }
    } else {
      const now = stageIndex(side, lead.status);
      if ((now >= 0 && now < stageIndex(side, target)) || lead.status === "Parked") {
        try {
          await setLeadStatus(lead.id, target, user.email, note);
        } catch (error) {
          console.error("setContactOutcome status update error:", error);
        }
      }
      if (target === "Replied" && lead.nextStep.endsWith("if no reply")) {
        try {
          await db.update(schema.leads).set({ nextStep: "Reply to them", nextDate: todayIST() }).where(eq(schema.leads.id, lead.id));
        } catch (error) {
          console.error("setContactOutcome next step update error:", error);
        }
      }
    }
  }
  refresh();
}

/** Someone reached outside the GTM engine (so nobody pitches them twice). */
export async function addContacted(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("leads.edit");
  const company = fstr(fd.get("company")).slice(0, 200);
  const person = fstr(fd.get("person")).slice(0, 200);
  const emailRaw = fstr(fd.get("email")).slice(0, 200);
  const email = normEmail(emailRaw);
  const channel = pick(fstr(fd.get("channel")), REACH_OUT_METHODS);

  if (!company && !person && !email) return { ok: false, message: "Add a company, a person or an email." };
  if (emailRaw && !email) return { ok: false, message: "That email doesn't look right." };
  if (!channel) return { ok: false, message: "Pick how you reached them." };

  let db;
  let lead: typeof schema.leads.$inferSelect | null = null;
  try {
    db = await getDb();
    // Link it to the lead when we have one (same email, or same company).
    const found = await db.query.leads.findFirst({
      where: and(
        eq(schema.leads.side, "client"),
        or(
          email ? eq(schema.leads.email, email) : undefined,
          company ? eq(sql`lower(${schema.leads.company})`, company.toLowerCase()) : undefined,
        ) ?? sql`false`,
      ),
    });
    lead = found ?? null;
  } catch (error) {
    console.error("addContacted database error:", error);
    return { ok: false, message: "Couldn't save. Try again." };
  }

  try {
    await db.insert(schema.contacted).values({
      side: "client",
      company,
      person,
      email,
      contactedOn: todayIST(),
      channel,
      outcome: "No reply",
      notes: `${ADDED_BY_HAND} ${user.email}`,
      leadId: lead?.id ?? null,
    });
  } catch (error) {
    console.error("addContacted insert error:", error);
    return { ok: false, message: "Couldn't save. Try again." };
  }
  refresh();
  const who = person || company || email;
  return { ok: true, message: lead ? `Added ${who}, linked to their lead.` : `Added ${who}.` };
}

/* ------------------------------------------------------------------ */
/* DMs and replies: sent by hand                                       */
/* ------------------------------------------------------------------ */

/** Someone copied a DM (or opened the post) to send it: others see "Priya is on it". */
export async function claimDm(rawId: unknown): Promise<void> {
  const user = await requirePermission("leads.edit");
  const id = Number(rawId);
  if (!Number.isInteger(id) || id < 1 || id >= 2_147_483_647) return;

  try {
    const db = await getDb();
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, id) });
    if (!lead || !(TO_REACH_STATUSES as readonly string[]).includes(lead.status)) return;
    if (await heldByOther(lead, user.email)) return; // someone else is on it: no second claim
    await logDmClaim(id, reachOutMethod(lead), user.email);
  } catch (error) {
    console.error("claimDm database error:", error);
  }
}

/** "Done": I sent it by hand. Moves the lead to Contacted, unless someone else already did. */
export async function dmDone(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const id = optInt(fd.get("leadId"));
  const back = `/reach-out?tab=dms${fd.get("all") === "1" ? "&all=1" : ""}`;
  if (!id || id < 1) redirect(back);

  let db;
  let lead: typeof schema.leads.$inferSelect | null = null;
  try {
    db = await getDb();
    const found = await db.query.leads.findFirst({ where: eq(schema.leads.id, id) });
    lead = found ?? null;
  } catch (error) {
    console.error("dmDone database error:", error);
    refresh();
    redirect(`${back}&notice=error`);
    return;
  }

  if (!lead) redirect(back);
  if (!(TO_REACH_STATUSES as readonly string[]).includes(lead.status)) {
    refresh();
    redirect(`${back}&notice=dm-already&lead=${id}`);
  }
  if (await heldByOther(lead, user.email)) {
    refresh();
    redirect(`${back}&notice=dm-held&lead=${id}`);
  }
  await markReachedOut(id, user.email);
  refresh();
  redirect(`${back}&notice=dm-done&lead=${id}`);
}

/** Take a teammate's lead over on purpose (the claim lock), then come back. */
export async function takeOverAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const id = optInt(fd.get("leadId"));
  const raw = String(fd.get("back") ?? "");
  const back = raw.startsWith("/reach-out") ? raw : "/reach-out";
  if (id && id > 0) {
    try {
      await takeOverLead(id, user.email);
    } catch (error) {
      console.error("takeOverAction error:", error);
    }
  }
  refresh();
  redirect(back);
}