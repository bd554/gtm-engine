/**
 * Resend: sign-in links, lead emails and optional alert emails.
 * Lead emails follow the brief's rules: plain text only, no tracking, From and
 * Reply-To from the sender settings, a `side` tag, and an idempotency key so a
 * double click can never send twice.
 */
import "server-only";
import { Resend } from "resend";
import { business } from "@/config/business";
import { env } from "./env";

let client: Resend | null = null;
function resend(): Resend | null {
  if (!env.resendApiKey) return null;
  client ??= new Resend(env.resendApiKey);
  return client;
}

export function emailConfigured(): boolean {
  return Boolean(env.resendApiKey);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * The sign-in email: a 6-digit code (also in the subject, so a phone shows it in
 * the notification) and a one-time link. The code only works in the browser
 * that asked for it, so seeing it on a lock screen is not enough to sign in.
 */
export async function sendLoginEmail(to: string, { link, code, name }: { link: string; code: string; name: string }): Promise<boolean> {
  const r = resend();
  if (!r) return false;
  const hi = name ? `Hi ${name},` : "Hi,";
  const { error } = await r.emails.send({
    from: env.authEmailFrom,
    to,
    subject: `${code} is your ${business.appName} sign-in code`,
    text: `${hi}\n\nYour ${business.appName} sign-in code:\n\n${code}\n\nType it on the sign-in page. Or use this link:\n${link}\n\nBoth work once, for 10 minutes. If you didn't ask for this, ignore this email.\n`,
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;color:#0B0E16;line-height:1.5">
<p>${escapeHtml(hi)}</p>
<p>Your <b>${business.appName}</b> sign-in code:</p>
<p style="margin:8px 0 18px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:34px;font-weight:700;letter-spacing:6px">${escapeHtml(code)}</p>
<p>Type it on the sign-in page. Or use the button:</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0B0E16;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none">Sign in</a></p>
<p style="color:#666;font-size:13px">Both work once, for 10 minutes. If you didn't ask for this, ignore this email.</p></div>`,
  });
  if (error) console.error("[email] login email failed:", error.message);
  return !error;
}

export type OutreachSendInput = {
  to: string;
  subject: string;
  text: string;
  /** Plain-looking HTML with clickable words (src/lib/email-style.ts) */
  html?: string;
  side: "client" | "freelancer";
  idempotencyKey: string;
  /** The teammate's own sender (src/lib/sender.ts); default OUTREACH_FROM. */
  from?: string;
  replyTo?: string;
};

export type OutreachSendResult = { ok: true; id: string } | { ok: false; error: string };

export async function sendOutreachEmail(input: OutreachSendInput): Promise<OutreachSendResult> {
  const r = resend();
  if (!r) return { ok: false, error: "Resend is not connected (RESEND_API_KEY missing)." };
  const { data, error } = await r.emails.send(
    {
      from: input.from || env.outreachFrom,
      to: input.to,
      replyTo: input.replyTo || env.outreachReplyTo,
      subject: input.subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
      tags: [{ name: "side", value: input.side }],
      // No opt-out line in the text (it reads weak), so mail
      // apps show their own "Unsubscribe" link; a reply to it lands in our inbox.
      ...(unsubscribeAddress() ? { headers: { "List-Unsubscribe": `<mailto:${unsubscribeAddress()}?subject=unsubscribe>` } } : {}),
    },
    { idempotencyKey: input.idempotencyKey },
  );
  if (error || !data) return { ok: false, error: error?.message ?? "Unknown Resend error" };
  return { ok: true, id: data.id };
}

function unsubscribeAddress(): string {
  const m = (env.outreachReplyTo || env.outreachFrom || "").match(/[^\s<>]+@[^\s<>]+/);
  return m ? m[0] : "";
}

/** Plain alert email (new lead, reply), when NOTIFY_EMAIL is set. */
export async function sendAlertEmail(subject: string, text: string): Promise<void> {
  const r = resend();
  if (!r || !env.notifyEmail) return;
  const { error } = await r.emails.send({ from: env.authEmailFrom, to: env.notifyEmail, subject, text });
  if (error) console.error("[email] alert failed:", error.message);
}
