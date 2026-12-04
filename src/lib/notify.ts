/**
 * Alerts: Slack (incoming webhook) and, optionally, an email to NOTIFY_EMAIL.
 * Alerts never throw: a failed ping must not lose a lead.
 */
import "server-only";
import type { Lead } from "@/db/schema";
import { business } from "@/config/business";
import { env } from "./env";
import { sendAlertEmail } from "./email";
import { getSettings } from "./settings";
import { truncate } from "./format";
import { leadTier, scoreLabel, scoreReason, tierHint } from "./score-words";

type SlackBlock = Record<string, unknown>;

export async function postToSlack(text: string, blocks?: SlackBlock[]): Promise<boolean> {
  if (!env.slackWebhookUrl) return false;
  try {
    const res = await fetch(env.slackWebhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(blocks ? { text, blocks } : { text }),
    });
    if (!res.ok) console.error("[slack] webhook returned", res.status);
    return res.ok;
  } catch (err) {
    console.error("[slack] webhook failed:", err);
    return false;
  }
}

function leadUrl(lead: Pick<Lead, "id" | "side">): string {
  return `${env.appUrl}/leads/${lead.id}`;
}

/** "Strong lead: Priya at Acme, Pune", then "Our kind of client · clear ask, no details" (score words: lib/score-words.ts). */
export async function notifyNewLead(lead: Lead): Promise<void> {
  try {
    const s = await getSettings(["notify.newLead", "notify.minScore"]);
    if (!s["notify.newLead"] || lead.score < s["notify.minScore"]) return;

    const who = [lead.name, lead.company].filter(Boolean).join(" at ") || "Unnamed lead";
    const where = lead.city ? `, ${lead.city}` : "";
    const side = lead.side === "client" ? "client" : "freelancer";
    // Scoring v2: "Hot lead (A1): …, reply within the hour".
    const tier = side === "client" ? leadTier(lead) : null;
    const headline = `${side === "client" ? scoreLabel(lead) : `${scoreLabel(lead.score)} (${business.sides.freelancer.label.toLowerCase()})`}: ${who}${where}${tier === "Hot" ? ` · ${tierHint(tier)}` : ""}`;
    const reason = lead.scoreWhy ? lead.scoreWhy.replace(/^[A-D][1-4] \w+: /, "") : scoreReason(lead.fit, lead.signal, side);
    const why = truncate(lead.aiSummary || lead.signalText, 280);
    const meta = [lead.domain, lead.signalType, lead.source].filter(Boolean).join(" · ");

    // The public reply drafted with the lead (lib/reply-draft.ts), ready to copy from Slack.
    const reply = lead.replyDraft ? truncate(lead.replyDraft, 2500) : "";
    const fence = "```";
    const blocks: SlackBlock[] = [
      { type: "section", text: { type: "mrkdwn", text: `*${headline}*\n${reason}${meta ? `\n${meta}` : ""}${why ? `\n>${why.replace(/\n/g, "\n>")}` : ""}` } },
      ...(reply
        ? [{ type: "section", text: { type: "mrkdwn", text: `*Reply, ready to post:*\n${fence}${reply.replaceAll(fence, "'''")}${fence}` } }]
        : []),
      {
        type: "actions",
        elements: [
          { type: "button", text: { type: "plain_text", text: `Open in ${business.appName}` }, url: leadUrl(lead) },
          ...(lead.signalLink ? [{ type: "button", text: { type: "plain_text", text: "See the post" }, url: lead.signalLink }] : []),
        ],
      },
    ];
    await postToSlack(headline, blocks);
    await sendAlertEmail(
      headline,
      `${reason}\n\n${why}\n\n${reply ? `Reply, ready to post:\n${reply}\n\n` : ""}${leadUrl(lead)}${lead.signalLink ? `\nPost: ${lead.signalLink}` : ""}\n`,
    );
  } catch (error) {
    console.error("notifyNewLead database error:", error);
  }
}

/** Replies and booked calls. */
export async function notifyLeadUpdate(lead: Lead, what: "reply" | "call"): Promise<void> {
  try {
    const key = what === "reply" ? "notify.reply" : "notify.callBooked";
    const s = await getSettings([key]);
    if (!s[key]) return;
    const who = [lead.name, lead.company].filter(Boolean).join(" at ") || "A lead";
    const text = what === "reply" ? `${who} replied` : `Call booked with ${who}`;
    await postToSlack(`${text} · ${leadUrl(lead)}`);
    await sendAlertEmail(text, leadUrl(lead));
  } catch (error) {
    console.error("notifyLeadUpdate database error:", error);
  }
}
