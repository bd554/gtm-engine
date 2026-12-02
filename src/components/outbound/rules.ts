/**
 * Reach out → Email helpers for the page and its actions. The sending rules
 * themselves live in @/lib/outreach (checkDraft / sendOutboxItems); this only
 * collects every problem on a draft at once, so the sender can fix them in one go.
 */
import "server-only";
import type { Lead, OutboxItem } from "@/db/schema";
import { fmtDateTime } from "@/lib/dates";
import { SENT_STATUSES } from "@/lib/funnel";
import { normEmail } from "@/lib/format";
import { checkDraft } from "@/lib/outreach";
import { getSetting } from "@/lib/settings";
import { OUTBOX_TYPES } from "@/lib/vocab";
import { who, type Names } from "./people";

/** Start of the line a new follow-up draft is created with. A draft still containing it is held back. */
export const FOLLOW_UP_MARKER = "[Write one or two lines";
export const FOLLOW_UP_PLACEHOLDER = `${FOLLOW_UP_MARKER} that add something new: a result, a question or a useful link. This draft can't be sent until you replace this line.]`;

/** Start of a Sent-list note written by "Add by hand" (followed by the person's email). */
export const ADDED_BY_HAND = "Added by hand by";

export function hasPlaceholder(body: string): boolean {
  return body.includes(FOLLOW_UP_MARKER);
}

/**
 * Needy lines kept out of every email on purpose: the "P.S. If this isn't
 * relevant…" opt-out and its cousins. Returns the
 * phrase found, or "".
 */
const NEEDY: [RegExp, string][] = [
  [/if this isn['’]?t relevant/i, "If this isn't relevant…"],
  [/sorry to bother/i, "Sorry to bother you"],
  [/no worries if not/i, "No worries if not"],
  [/feel free to ignore/i, "Feel free to ignore"],
  [/won['’]?t (?:email|message|bother) (?:you )?again/i, "I won't email again"],
];
export function neediness(body: string): string {
  return NEEDY.find(([re]) => re.test(body))?.[1] ?? "";
}

/** The lead's page says this exact address is verified, but the draft still says otherwise. */
export function verifiedByLead(item: Pick<OutboxItem, "toEmail" | "emailStatus">, lead: Pick<Lead, "email" | "emailStatus"> | null | undefined): boolean {
  return Boolean(lead) && item.emailStatus !== "Verified" && lead?.emailStatus === "Verified" && normEmail(lead.email) !== "" && normEmail(lead.email) === normEmail(item.toEmail);
}

export type Problem = { text: string; fix?: "lead" };

/**
 * Every problem checkDraft() would raise, in order, in plain words. checkDraft
 * stops at the first one; for the problems that can be fixed in the editor
 * (address status, empty subject, the follow-up placeholder) we pretend it's
 * fixed and check again. Needy lines are added on top.
 */
export async function draftProblems(item: OutboxItem): Promise<Problem[]> {
  const problems: Problem[] = [];
  let cur = item;
  for (let i = 0; i < 5; i++) {
    const p = await checkDraft(cur);
    if (!p) break;
    if (p.startsWith("Replace the placeholder")) {
      problems.push({ text: "Replace the [Write one or two lines…] placeholder with your own words." });
      cur = { ...cur, body: cur.body.replace(/\[Write one or two lines/gi, "") };
      continue;
    }
    if (p.startsWith("Address is ")) {
      problems.push(
        item.leadId
          ? { text: `We only email verified addresses, and this one is ${item.emailStatus.toLowerCase()}. Mark it verified on the lead's page once you've checked it, or skip this draft.`, fix: "lead" }
          : { text: `We only email verified addresses, and this one is ${item.emailStatus.toLowerCase()}. Skip this draft, or change the address to one you've checked.` },
      );
      cur = { ...cur, emailStatus: "Verified" };
      continue;
    }
    problems.push({ text: p });
    if (p.startsWith("Subject is empty")) cur = { ...cur, subject: "x" };
    else break;
  }
  const needy = neediness(item.body);
  if (needy && !(await getSetting("outreach.requireOptOut"))) problems.push({ text: `Take out "${needy}". We don't send needy lines like that any more.` });
  return problems;
}

/** Why a draft is no longer waiting: "Priya sent this email at 28 Nov, 10:42 am." */
export function goneText(item: OutboxItem | null | undefined, names: Names, me: string): string {
  if (!item) return "This draft was deleted.";
  if ((SENT_STATUSES as readonly string[]).includes(item.status)) {
    const by = who(item.approvedBy, names, me);
    return `${by || "Someone"} sent this email${item.sentAt ? ` at ${fmtDateTime(item.sentAt)}` : ""}.`;
  }
  if (item.status === "Skipped") {
    const by = item.notes.match(/^Skipped by (\S+)/)?.[1];
    return by ? `${who(by, names, me)} skipped this draft.` : `This draft was skipped${item.notes ? ` (${item.notes.toLowerCase()})` : ""}.`;
  }
  return "This draft isn't waiting any more.";
}

/** The follow-up that comes after the latest sent type, or null when both have gone out. */
export function nextFollowUp(sentTypes: string[]): (typeof OUTBOX_TYPES)[number] | null {
  if (sentTypes.includes("Follow-up 2")) return null;
  if (sentTypes.includes("Follow-up 1")) return "Follow-up 2";
  if (sentTypes.includes("First email")) return "Follow-up 1";
  return null;
}
