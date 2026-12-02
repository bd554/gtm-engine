/**
 * Connect Gmail: each sender connects their own Gmail (or Google Workspace)
 * account on the sending domain once. Then "Open in Gmail" writes the email straight
 * into their Gmail drafts, formatted, and opens it; they press Send there. The
 * engine looks at the draft's thread every hour (and when Reach out opens) and
 * marks the email sent by itself.
 *
 * Scopes: gmail.compose (create and update drafts; we never send) and
 * gmail.metadata (labels and headers only, never the body), plus openid/email
 * to learn which account was connected. Google's refresh token is stored
 * encrypted (AES-256-GCM, key derived from GOOGLE_CLIENT_SECRET) in the
 * `secrets` table under "gmail:<sending address>", never shown or returned.
 */
import "server-only";
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "./env";

export const GMAIL_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.metadata",
];
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export function gmailConfigured(): boolean {
  return Boolean(env.googleClientId && env.googleClientSecret);
}

export function gmailRedirectUri(): string {
  return `${env.appUrl}/api/google/callback`;
}

/* ------------------------------------------------------------------ */
/* Sealing the refresh token                                           */
/* ------------------------------------------------------------------ */

function sealKey(): Buffer {
  return Buffer.from(hkdfSync("sha256", env.googleClientSecret ?? "", "gtm-engine", "gmail-refresh-token", 32));
}

function seal(text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", sealKey(), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

function unseal(sealed: string): string | null {
  try {
    const raw = Buffer.from(sealed, "base64");
    const d = createDecipheriv("aes-256-gcm", sealKey(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* The sign-in round trip's state                                      */
/* ------------------------------------------------------------------ */

function mac(text: string): string {
  return createHmac("sha256", sealKey()).update(text).digest("base64url");
}

/** "<address>|<login email>|<nonce>|<time>" plus its signature. The nonce also sits in a cookie. */
export function signState(address: string, login: string, nonce: string): string {
  const body = Buffer.from(`${address}|${login}|${nonce}|${Date.now()}`).toString("base64url");
  return `${body}.${mac(body)}`;
}

export function readState(state: string, nonce: string): { address: string; login: string } | null {
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(mac(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const [address, login, n, at] = Buffer.from(body, "base64url").toString("utf8").split("|");
  if (!address || !login || n !== nonce || Date.now() - Number(at) > 15 * 60_000) return null;
  return { address, login };
}

export function googleAuthUrl(state: string, address: string): string {
  const p = new URLSearchParams({
    client_id: env.googleClientId ?? "",
    redirect_uri: gmailRedirectUri(),
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    login_hint: address,
    state,
  });
  const domain = address.split("@")[1];
  if (domain) p.set("hd", domain);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

/** Trade the code from Google's consent page for a refresh token and the account's address. */
export async function exchangeCode(code: string): Promise<{ ok: true; refreshToken: string; email: string; scopes: string } | { ok: false; error: string }> {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.googleClientId ?? "",
      client_secret: env.googleClientSecret ?? "",
      redirect_uri: gmailRedirectUri(),
      grant_type: "authorization_code",
    }),
  });
  const j = (await r.json().catch(() => ({}))) as { refresh_token?: string; id_token?: string; scope?: string; error?: string; error_description?: string };
  if (!r.ok || !j.refresh_token || !j.id_token) return { ok: false, error: j.error_description || j.error || `Google said ${r.status}` };
  // The id_token came straight from Google over TLS in this exchange, so its claims can be read as they are.
  let email = "";
  try {
    const claims = JSON.parse(Buffer.from(j.id_token.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: string; email_verified?: boolean };
    if (claims.email_verified !== false) email = (claims.email ?? "").toLowerCase();
  } catch {
    // handled below
  }
  if (!email) return { ok: false, error: "Google didn't say which account this is." };
  return { ok: true, refreshToken: j.refresh_token, email, scopes: j.scope ?? "" };
}

/* ------------------------------------------------------------------ */
/* Stored connections                                                  */
/* ------------------------------------------------------------------ */

type Stored = { email: string; token: string; connectedAt: string; connectedBy: string; lastCheckAt?: string; lastError?: string };
export type GmailConnection = { email: string; connectedAt: string; connectedBy: string; lastCheckAt?: string; lastError?: string };

const keyFor = (address: string) => `gmail:${address.trim().toLowerCase()}`;

async function readStored(address: string): Promise<Stored | null> {
  if (!address) return null;
  const db = await getDb();
  const row = await db.query.secrets.findFirst({ where: eq(schema.secrets.key, keyFor(address)) });
  if (!row) return null;
  try {
    return JSON.parse(row.value) as Stored;
  } catch {
    return null;
  }
}

async function writeStored(address: string, s: Stored): Promise<void> {
  const db = await getDb();
  const value = JSON.stringify(s);
  await db
    .insert(schema.secrets)
    .values({ key: keyFor(address), value })
    .onConflictDoUpdate({ target: schema.secrets.key, set: { value, updatedAt: new Date() } });
}

/** The Gmail connected for this sending address (no token in it), or null. */
export async function gmailConnection(address: string): Promise<GmailConnection | null> {
  const s = await readStored(address);
  if (!s) return null;
  return { email: s.email, connectedAt: s.connectedAt, connectedBy: s.connectedBy, lastCheckAt: s.lastCheckAt, lastError: s.lastError };
}

export async function saveGmailConnection(address: string, { refreshToken, email, by }: { refreshToken: string; email: string; by: string }): Promise<void> {
  tokens.delete(address.toLowerCase());
  await writeStored(address, { email, token: seal(refreshToken), connectedAt: new Date().toISOString(), connectedBy: by });
}

/** Disconnect: forget the token here and revoke it at Google. */
export async function removeGmailConnection(address: string): Promise<void> {
  const s = await readStored(address);
  tokens.delete(address.toLowerCase());
  const db = await getDb();
  await db.delete(schema.secrets).where(eq(schema.secrets.key, keyFor(address)));
  const token = s ? unseal(s.token) : null;
  if (token) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => undefined);
}

async function noteCheck(address: string, error: string | null): Promise<void> {
  const s = await readStored(address);
  if (!s) return;
  await writeStored(address, { ...s, lastCheckAt: new Date().toISOString(), lastError: error ?? undefined });
}

/** Short-lived access tokens, per server instance. */
const tokens = new Map<string, { token: string; until: number }>();

async function accessToken(address: string): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const a = address.toLowerCase();
  const cached = tokens.get(a);
  if (cached && cached.until > Date.now() + 60_000) return { ok: true, token: cached.token };
  if (!gmailConfigured()) return { ok: false, error: "Connect Gmail isn't set up yet (Google keys missing in Vercel)." };
  const s = await readStored(a);
  const refresh = s ? unseal(s.token) : null;
  if (!s || !refresh) return { ok: false, error: "Gmail isn't connected. Connect it in Reach out." };
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.googleClientId ?? "", client_secret: env.googleClientSecret ?? "", refresh_token: refresh, grant_type: "refresh_token" }),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!r.ok || !j.access_token) {
    const error = j.error === "invalid_grant" ? "Gmail access was removed. Connect Gmail again in Reach out." : `Google said ${j.error ?? r.status}.`;
    await noteCheck(a, error);
    return { ok: false, error };
  }
  tokens.set(a, { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return { ok: true, token: j.access_token };
}

async function gmailFetch(address: string, path: string, init: RequestInit = {}): Promise<{ ok: true; status: number; json: unknown } | { ok: false; status: number; error: string }> {
  const t = await accessToken(address);
  if (!t.ok) return { ok: false, status: 401, error: t.error };
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${t.token}`, "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(15_000),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (json as { error?: { message?: string } }).error?.message ?? `Gmail said ${r.status}`;
    return { ok: false, status: r.status, error: msg };
  }
  return { ok: true, status: r.status, json };
}

/* ------------------------------------------------------------------ */
/* Drafts                                                              */
/* ------------------------------------------------------------------ */

function header(v: string): string {
  const clean = v.replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

/** "Your Name <a@b.com>" with a non-ASCII name encoded. */
function addressHeader(from: string): string {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (!m) return from.trim();
  return m[1] ? `${header(m[1])} <${m[2]}>` : `<${m[2]}>`;
}

function b64lines(text: string): string {
  return (
    Buffer.from(text, "utf8")
      .toString("base64")
      .match(/.{1,76}/g)
      ?.join("\r\n") ?? ""
  );
}

/** A plain-text + HTML email, as Gmail's API wants it (base64url of the MIME message). */
export function mimeMessage({ from, to, subject, text, html }: { from: string; to: string; subject: string; text: string; html: string }): string {
  const boundary = `hq-${randomBytes(12).toString("hex")}`;
  const lines = [
    `From: ${addressHeader(from)}`,
    `To: ${to.replace(/[\r\n,;]+/g, "")}`,
    `Subject: ${header(subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64lines(text),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64lines(html),
    `--${boundary}--`,
    "",
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

export type DraftResult = { ok: true; draftId: string; messageId: string; threadId: string } | { ok: false; error: string };

/** Write the email into the sender's Gmail drafts (updating the one made earlier for it, if it's still there). */
export async function writeGmailDraft(
  address: string,
  email: { from: string; to: string; subject: string; text: string; html: string },
  existingDraftId?: string | null,
): Promise<DraftResult> {
  const raw = mimeMessage(email);
  type Draft = { id?: string; message?: { id?: string; threadId?: string } };
  let r = existingDraftId
    ? await gmailFetch(address, `/drafts/${encodeURIComponent(existingDraftId)}`, { method: "PUT", body: JSON.stringify({ id: existingDraftId, message: { raw } }) })
    : null;
  if (!r || (!r.ok && (r.status === 404 || r.status === 400))) {
    r = await gmailFetch(address, "/drafts", { method: "POST", body: JSON.stringify({ message: { raw } }) });
  }
  if (!r.ok) return { ok: false, error: r.error };
  const d = r.json as Draft;
  if (!d.id || !d.message?.id || !d.message.threadId) return { ok: false, error: "Gmail didn't return the draft." };
  return { ok: true, draftId: d.id, messageId: d.message.id, threadId: d.message.threadId };
}

/** Best effort: remove a draft the engine wrote (when its email is skipped or deleted here). */
export async function deleteGmailDraft(address: string, draftId: string): Promise<void> {
  await gmailFetch(address, `/drafts/${encodeURIComponent(draftId)}`, { method: "DELETE" }).catch(() => undefined);
}

/** Opens that draft in Gmail, in the sender's account. */
export function gmailDraftUrl(address: string, messageId: string): string {
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#drafts?compose=${encodeURIComponent(messageId)}`;
}

/**
 * Was anything in this thread sent? Looks at labels only (gmail.metadata).
 * "gone" = the thread no longer exists (the draft was deleted without sending).
 */
export async function threadSent(address: string, threadId: string): Promise<{ ok: true; sent: boolean; at?: Date; gone?: boolean } | { ok: false; error: string }> {
  const r = await gmailFetch(address, `/threads/${encodeURIComponent(threadId)}?format=metadata&metadataHeaders=To`);
  if (!r.ok) return r.status === 404 ? { ok: true, sent: false, gone: true } : { ok: false, error: r.error };
  const msgs = ((r.json as { messages?: { labelIds?: string[]; internalDate?: string }[] }).messages ?? []).filter(
    (m) => m.labelIds?.includes("SENT") && !m.labelIds.includes("DRAFT"),
  );
  if (!msgs.length) return { ok: true, sent: false };
  const at = Number(msgs[0].internalDate);
  return { ok: true, sent: true, at: Number.isFinite(at) && at > 0 ? new Date(at) : undefined };
}

/** After a sync pass: when this Gmail was last checked, and any problem. */
export async function noteGmailCheck(address: string, error: string | null): Promise<void> {
  await noteCheck(address, error);
}
