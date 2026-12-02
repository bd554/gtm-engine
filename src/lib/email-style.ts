/**
 * How outreach emails look and sound.
 *
 * - Links are written in the draft as [words](https://…) and go out as a
 *   clickable word in a plain-looking HTML email (no images, no design), with a
 *   plain-text copy where the link shows as "words (https://…)". No bare URLs,
 *   and nothing after the sign-off.
 * - One link per email, to the sender's page (/hi/<name>: the main call to
 *   action + "book a call"); light formatting is fine: **bold** and "- "
 *   bullets. The HTML is built like an email typed in Gmail.
 * - styleIssues() is the "sounds like a template" check: openers and stock
 *   lines that make a draft read like a pitch, plus the banned phrases in
 *   business.voice. It never blocks a send; it shows under the draft in Reach
 *   out and comes back to the drafting run, which rewrites the draft.
 *
 * No server-only imports: the Reach out editor runs the check live.
 */
import { business } from "@/config/business";

const LINK = /\[([^\]\n]{1,120})\]\((https?:\/\/[^\s)]{1,500})\)/g;
const BOLD = /\*\*([^*\n]{1,200})\*\*/g;
const BULLET = /^\s*[-•*]\s+(.+)$/;

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function lines(body: string): string[] {
  return body.replace(/\r\n/g, "\n").trim().split("\n");
}

/** How many [words](url) links the draft has. One link per email, to the sender's page. */
export function linkCount(body: string): number {
  return [...body.matchAll(LINK)].length;
}

/**
 * The sign-off carries no link (one link per email): in the last short block,
 * "Founder, [Acme](https://…)" becomes "Founder, Acme".
 */
export function unlinkSignOff(body: string): string {
  const paras = body.replace(/\r\n/g, "\n").trim().split(/\n{2,}/);
  const last = paras.length - 1;
  const block = paras[last] ?? "";
  if (last < 1 || block.split("\n").length > 3 || block.length > 160) return paras.join("\n\n");
  paras[last] = block.replace(LINK, "$1");
  return paras.join("\n\n");
}

/** The plain-text version: [words](url) becomes "words (url)", **bold** loses its stars. */
export function emailText(body: string): string {
  return (
    body
      .replace(/\r\n/g, "\n")
      .trim()
      .replace(LINK, (_m, words: string, url: string) => `${words} (${url})`)
      .replace(BOLD, "$1") + "\n"
  );
}

/** One line of text with its **bold** words and [words](url) links, as HTML. */
function inline(line: string): string {
  let out = "";
  let last = 0;
  for (const m of line.matchAll(LINK)) {
    out += escapeHtml(line.slice(last, m.index)).replace(BOLD, "<b>$1</b>");
    out += `<a href="${escapeHtml(m[2])}">${escapeHtml(m[1]).replace(BOLD, "$1")}</a>`;
    last = (m.index ?? 0) + m[0].length;
  }
  out += escapeHtml(line.slice(last)).replace(BOLD, "<b>$1</b>");
  return out;
}

/**
 * The HTML version, built the way Gmail builds an email you type:
 * one <div> per line, an empty line between paragraphs, "- " lines as a bullet
 * list, **bold**, links on words, and the sender's name in bold in the sign-off.
 * No fonts, colours, images or buttons, so pasted into Gmail it looks typed and
 * Gmail's own font applies. `font` adds a plain Arial look for the Resend path.
 */
export function emailHtml(body: string, opts: { signName?: string; font?: boolean } = {}): string {
  const all = lines(body);
  const sign = (opts.signName ?? "").trim().toLowerCase();
  // The sign-off: the last few lines after the final blank line.
  let signFrom = all.length;
  for (let i = all.length - 1; i >= 0 && all.length - i <= 3; i--) {
    if (!all[i].trim()) break;
    signFrom = i;
  }
  const html: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) html.push(`<ul>${list.map((l) => `<li>${l}</li>`).join("")}</ul>`);
    list = [];
  };
  all.forEach((raw, i) => {
    const line = raw.trimEnd();
    const bullet = line.match(BULLET);
    if (bullet) {
      list.push(inline(bullet[1]));
      return;
    }
    flush();
    if (!line.trim()) {
      html.push("<div><br></div>");
      return;
    }
    const isName = i >= signFrom && sign !== "" && line.trim().replace(/[,.]$/, "").toLowerCase() === sign;
    html.push(`<div>${isName ? `<b>${inline(line.trim())}</b>` : inline(line)}</div>`);
  });
  flush();
  const style = opts.font ? ' style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#222"' : "";
  return `<div dir="ltr"${style}>${html.join("")}</div>`;
}

/** True when the draft has a bare URL (outside [words](url)). */
export function hasBareUrl(body: string): boolean {
  return /https?:\/\/\S+/.test(body.replace(LINK, ""));
}

/**
 * The Gmail window to send from: a new email from that account with the address
 * and subject filled in. The body is pasted (it keeps its formatting), unless
 * copying failed, when it goes in as plain text.
 */
export function gmailComposeUrl({ account, to, subject, body }: { account: string; to: string; subject: string; body?: string }): string {
  const q = [
    account ? `authuser=${encodeURIComponent(account)}` : "",
    "view=cm",
    "fs=1",
    "tf=1",
    `to=${encodeURIComponent(to)}`,
    `su=${encodeURIComponent(subject)}`,
    body ? `body=${encodeURIComponent(body)}` : "",
  ].filter(Boolean);
  return `https://mail.google.com/mail/?${q.join("&")}`;
}

const OPENERS: { re: RegExp; issue: string }[] = [
  { re: /^\s*(hey|hi|hello|heyy)[^\n]*\n+\s*(saw|read|came across|noticed|spotted|found) (your|the|their|[A-Z][\w&'’.-]*'s)\b/i, issue: 'Opens with how we found them ("Saw your post…"). Open with something about them instead.' },
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const STOCK: { re: RegExp; issue: string }[] = [
  { re: /yes, this is a pitch/i, issue: 'Opens the ask as a pitch ("Yes, this is a pitch").' },
  { re: /hope this (email )?finds you well/i, issue: 'Stock line: "hope this finds you well".' },
  // The phrases the business config bans (business.voice.bannedPhrases).
  ...business.voice.bannedPhrases
    .filter((p) => p.trim() && !/hope this (email )?finds you well/i.test(p))
    .map((p) => ({ re: new RegExp(`\\b${escapeRe(p.trim())}\\b`, "i"), issue: `Stock line: "${p.trim()}".` })),
];

/** Things that make a draft read like a template or a pitch. Empty when it reads fine. */
export function styleIssues(body: string): string[] {
  const issues: string[] = [];
  for (const o of OPENERS) if (o.re.test(body)) issues.push(o.issue);
  for (const s of STOCK) if (s.re.test(body)) issues.push(s.issue);
  if (hasBareUrl(body)) issues.push("Has a bare link. Put the link inside words: [see how it works, or grab 15 minutes with me](your page link).");
  const links = linkCount(unlinkSignOff(body));
  if (links > 1) issues.push(`Has ${links} links. Use one: your page link, which has both "get started" and "book a call".`);
  const words = body.replace(LINK, "$1").split(/\s+/).filter(Boolean).length;
  if (words > 170) issues.push(`Long: ${words} words. Aim for about 120.`);
  return issues;
}
