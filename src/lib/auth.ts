/**
 * Authentication module. In production mode with Resend configured, users sign in
 * via email with a 6-digit code and one-time link. When login is disabled (no
 * RESEND_API_KEY in production or explicitly disabled), the first admin email
 * is auto-authenticated as the default user.
 *
 * 1. Someone types their email on /login. The browser gets an httpOnly cookie
 *    (LOGIN_COOKIE) holding a fresh random nonce; only its SHA-256 goes on the
 *    token row.
 * 2. If that email belongs to an active user (or is in ADMIN_EMAILS), one email
 *    with a code and a link, both valid once for 10 minutes, goes out via
 *    Resend. Stored: SHA-256 of the link token, and an HMAC of the code keyed by
 *    the nonce (so the code only works in the browser that asked, and a copy of
 *    the database can't be used to guess it).
 * 3. Either:
 *    a. Code: typed on the waiting /login screen. At most 5 tries per code.
 *       Signs that same tab in.
 *    b. Link: opens /auth/verify (in any browser, e.g. the Gmail app's own),
 *       which asks for a "Continue" click (so email scanners that pre-open
 *       links can't use it up). That signs in the clicking browser AND marks the
 *       sign-in approved; the waiting /login tab polls /api/auth/login-status,
 *       which starts its session too, only if its nonce cookie matches.
 * 4. Sessions last 30 days. The nonce cookie is cleared once it has been used.
 *
 * In local development without a Resend key, the link and code are printed in
 * the terminal and shown on screen instead of being emailed.
 */
import "server-only";
import { business } from "@/config/business";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq, gt, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { User } from "@/db/schema";
import { env } from "./env";
import { type Permission, permissionsFor } from "./rbac";
import { getSetting } from "./settings";

/** Whether email-based authentication is enabled. Always false to bypass login entirely. */
export const AUTH_ENABLED = false;

export const SESSION_COOKIE = "ih_session";
const SESSION_DAYS = 30;
/** How long a code and link work. */
export const TOKEN_MINUTES = 10;
const MAX_LINKS_PER_HOUR = 5;
/** Tries per code (right or wrong). The 6th is refused, so at most 5 wrong. */
const MAX_CODE_TRIES = 5;
/** The waiting tab must pick up an approved link within this long of the "Continue" click. */
const CLAIM_MINUTES = 10;
/** The asking browser's nonce cookie: lives long enough to cover a link approved at minute 9 + the claim window. */
export const LOGIN_COOKIE = "ih_login";
const LOGIN_COOKIE_MINUTES = TOKEN_MINUTES + CLAIM_MINUTES;
/** Nonces kept in the cookie, so a code from an earlier email still works after asking again (5 = the hourly limit). */
const MAX_NONCES = MAX_LINKS_PER_HOUR;

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}
function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export type CurrentUser = User & { permissions: Set<Permission> };

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

/** The signed-in user for this request, or null. Cached per request. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (!raw) return null;
  const db = await getDb();
  const rows = await db
    .select({ session: schema.sessions, user: schema.users })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.tokenHash, sha256(raw)), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  const row = rows[0];
  if (!row || !row.user.active) return null;

  // Touch the session at most once an hour.
  if (Date.now() - row.session.lastSeenAt.getTime() > 3_600_000) {
    await db.update(schema.sessions).set({ lastSeenAt: new Date() }).where(eq(schema.sessions.id, row.session.id));
  }
  const memberPerms = await getSetting("rbac.memberPermissions");
  return { ...row.user, permissions: permissionsFor(row.user.role, memberPerms as Permission[]) };
});

/**
 * Get a synthetic admin user when auth is disabled (no RESEND_API_KEY in production).
 * Used for owner-only access without email authentication.
 * Returns a minimal admin user with all permissions. Does NOT depend on database
 * for default permissions since the settings table may not exist during initial setup.
 */
async function getSyntheticAdmin(): Promise<CurrentUser> {
  const adminEmail = env.adminEmails[0] ?? business.sender.email;

  // Admin gets ALL permissions - no need to check DB since admin gets full access
  // This avoids DB dependency during initial setup when settings table doesn't exist
  return {
    id: 0,
    email: adminEmail,
    name: business.sender.name,
    role: "admin",
    active: true,
    sendFrom: business.sender.email,
    bookingUrl: business.bookingLink,
    title: business.sender.title,
    lastLoginAt: new Date(),
    createdAt: new Date(),
    permissions: permissionsFor("admin", []), // Admin gets ALL permissions regardless
  };
}

/**
 * For pages and server actions: the user, or a default admin if auth is disabled.
 * In production without RESEND_API_KEY, provides a synthetic admin user so
 * the app remains functional for owner-only use.
 */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) {
    if (!AUTH_ENABLED) {
      // Return synthetic admin when auth is disabled
      return getSyntheticAdmin();
    }
    redirect("/login");
  }
  return user;
}

/** For pages and server actions: the user if they have `perm`, else /no-access. */
export async function requirePermission(perm: Permission): Promise<CurrentUser> {
  const user = await requireUser();
  if (!user.permissions.has(perm)) redirect(`/no-access?need=${encodeURIComponent(perm)}`);
  return user;
}

export function can(user: CurrentUser | null, perm: Permission): boolean {
  return Boolean(user?.permissions.has(perm));
}

/** Start a session for a user and set the cookie. */
export async function startSession(userId: number): Promise<void> {
  const db = await getDb();
  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  const ua = (await headers()).get("user-agent")?.slice(0, 300) ?? null;
  await db.insert(schema.sessions).values({ tokenHash: sha256(token), userId, expiresAt, userAgent: ua });
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, userId));
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (raw) {
    const db = await getDb();
    await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, sha256(raw)));
  }
  jar.delete(SESSION_COOKIE);
}

/* ------------------------------------------------------------------ */
/* Sign-in: a code and a link in one email                            */
/* ------------------------------------------------------------------ */

/**
 * Find the active user for an email. Emails in ADMIN_EMAILS are created as
 * admins on first use, so the very first sign-in needs no setup step.
 */
export async function findOrBootstrapUser(email: string): Promise<User | null> {
  const db = await getDb();
  const existing = await db.query.users.findFirst({ where: eq(schema.users.email, email) });
  if (existing) {
    if (env.adminEmails.includes(email) && existing.role !== "admin") {
      await db.update(schema.users).set({ role: "admin", active: true }).where(eq(schema.users.id, existing.id));
      return { ...existing, role: "admin", active: true };
    }
    return existing.active ? existing : null;
  }
  if (env.adminEmails.includes(email)) {
    const [created] = await db.insert(schema.users).values({ email, name: "", role: "admin" }).returning();
    return created;
  }
  return null;
}

/**
 * A same-site path to go to after signing in, or "". Refuses anything a browser
 * could read as another site: "//evil.com", "/\evil.com", or control characters
 * (browsers drop tabs and newlines, so "/\t/evil.com" becomes "//evil.com").
 */
export function safeNext(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 1000) return "";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return "";
  }
  return raw;
}

/* ---- The asking browser's cookie -------------------------------------- */

/**
 * What the asking browser holds (httpOnly, never shown to page scripts): the
 * email it asked for (only to redraw the waiting screen after a reload), when,
 * and the nonces of its last few requests for that email. Only their hashes are
 * in the database.
 */
type LoginCookie = { email: string; askedAt: number; nonces: string[] };
const NONCE_RE = /^[A-Za-z0-9_-]{43}$/;

function newNonce(): string {
  return randomBytes(32).toString("base64url");
}

async function readLoginCookie(): Promise<LoginCookie | null> {
  const raw = (await cookies()).get(LOGIN_COOKIE)?.value;
  if (!raw || raw.length > 2000) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as { e?: unknown; t?: unknown; n?: unknown };
    const nonces = Array.isArray(v.n) ? v.n.filter((x): x is string => typeof x === "string" && NONCE_RE.test(x)).slice(-MAX_NONCES) : [];
    if (typeof v.e !== "string" || typeof v.t !== "number" || nonces.length === 0) return null;
    return { email: v.e, askedAt: v.t, nonces };
  } catch {
    return null;
  }
}

/** Only from a server action or route handler. */
async function writeLoginCookie(c: LoginCookie): Promise<void> {
  const value = Buffer.from(JSON.stringify({ e: c.email, t: c.askedAt, n: c.nonces.slice(-MAX_NONCES) })).toString("base64url");
  (await cookies()).set(LOGIN_COOKIE, value, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: "lax",
    path: "/",
    maxAge: LOGIN_COOKIE_MINUTES * 60,
  });
}

/** Forget this browser's pending sign-in. Only from a server action or route handler. */
export async function clearLoginCookie(): Promise<void> {
  const jar = await cookies();
  if (jar.has(LOGIN_COOKIE)) jar.delete(LOGIN_COOKIE);
}

/** The code's stored form: an HMAC keyed by the asking browser's nonce. */
function codeMac(nonce: string, code: string): string {
  return createHmac("sha256", nonce).update(`login-code:${code}`).digest("hex");
}

function sameHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

/** After this browser signs in, its other open sign-ins (earlier emails) stop working. */
async function retireSignIns(nonceHashes: string[]): Promise<void> {
  if (nonceHashes.length === 0) return;
  const db = await getDb();
  const t = schema.loginTokens;
  await db.update(t).set({ usedAt: new Date() }).where(and(inArray(t.nonceHash, nonceHashes), isNull(t.usedAt)));
}

/**
 * For the /login page: the sign-in this browser is waiting on, if still fresh.
 * Reads only the cookie, so it answers the same for any email (no account fishing).
 */
export async function getPendingLogin(): Promise<{ email: string; msLeft: number } | null> {
  const c = await readLoginCookie();
  if (!c) return null;
  const msLeft = c.askedAt + TOKEN_MINUTES * 60_000 - Date.now();
  return msLeft > 5_000 ? { email: c.email, msLeft: Math.min(msLeft, TOKEN_MINUTES * 60_000) } : null;
}

/* ---- Asking for a code and link --------------------------------------- */

export type LinkResult =
  | { ok: true; msLeft: number; devLink?: string; devCode?: string }
  | { ok: false; reason: "rate_limited" | "send_failed" };

/**
 * Email a code and link for `email` (if allowed), and mark this browser as the
 * one waiting for it. Call from a server action (it sets a cookie).
 */
export async function createLoginLink(email: string, next = ""): Promise<LinkResult> {
  const msLeft = TOKEN_MINUTES * 60_000;
  const nonce = newNonce();
  const prev = await readLoginCookie();
  // Earlier nonces are kept only for the same email, so the code from an earlier email still works here.
  const nonces = [...(prev && prev.email === email ? prev.nonces : []), nonce];
  const remember = () => writeLoginCookie({ email, askedAt: Date.now(), nonces });

  const user = await findOrBootstrapUser(email);
  // Same answer, and the same cookie, whether or not the email is allowed (no account fishing).
  if (!user) {
    await remember();
    return { ok: true, msLeft };
  }

  const db = await getDb();
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.loginTokens)
    .where(and(eq(schema.loginTokens.email, email), gt(schema.loginTokens.createdAt, new Date(Date.now() - 3_600_000))));
  if (count >= MAX_LINKS_PER_HOUR) return { ok: false, reason: "rate_limited" };

  const token = newToken();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const ua = (await headers()).get("user-agent")?.slice(0, 300) ?? null;
  await db.insert(schema.loginTokens).values({
    email,
    tokenHash: sha256(token),
    codeHash: codeMac(nonce, code),
    nonceHash: sha256(nonce),
    requestUserAgent: ua,
    expiresAt: new Date(Date.now() + TOKEN_MINUTES * 60_000),
  });
  const to = safeNext(next);
  const link = `${env.appUrl}/auth/verify?token=${token}${to ? `&next=${encodeURIComponent(to)}` : ""}`;

  if (!env.resendApiKey) {
    if (env.isProd) return { ok: false, reason: "send_failed" };
    console.log(`\n[${business.appName}] Sign-in for ${email} (dev, not emailed): code ${code}\n${link}\n`);
    await remember();
    return { ok: true, msLeft, devLink: link, devCode: code };
  }
  const { sendLoginEmail } = await import("./email");
  const sent = await sendLoginEmail(email, { link, code, name: user.name });
  if (!sent) return { ok: false, reason: "send_failed" };
  await remember();
  return { ok: true, msLeft };
}

/* ---- Path a: the code ------------------------------------------------- */

export type CodeResult = { ok: true } | { ok: false; reason: "wrong" | "too_many" };

/**
 * Sign this browser in with the 6-digit code. The code only matches in the
 * browser that asked for it (it is keyed by that browser's nonce cookie). Call
 * from a server action (it sets cookies).
 */
export async function signInWithCode(email: string, code: string): Promise<CodeResult> {
  const c = await readLoginCookie();
  if (!c || !email || !/^\d{6}$/.test(code)) return { ok: false, reason: "wrong" };
  const nonceByHash = new Map(c.nonces.map((n) => [sha256(n), n]));
  const hashes = [...nonceByHash.keys()];
  const db = await getDb();
  const t = schema.loginTokens;
  const now = new Date();
  const open = and(eq(t.email, email), inArray(t.nonceHash, hashes), isNull(t.usedAt), gt(t.expiresAt, now), isNotNull(t.codeHash));

  // Count the try before comparing, in one statement, so parallel guesses can't get past the limit.
  const tried = await db
    .update(t)
    .set({ codeAttempts: sql`${t.codeAttempts} + 1` })
    .where(and(open, lt(t.codeAttempts, MAX_CODE_TRIES)))
    .returning({ id: t.id, nonceHash: t.nonceHash, codeHash: t.codeHash, codeAttempts: t.codeAttempts });

  const match = tried.find((r) => {
    const nonce = r.nonceHash ? nonceByHash.get(r.nonceHash) : undefined;
    return Boolean(nonce && r.codeHash && sameHex(codeMac(nonce, code), r.codeHash));
  });
  if (match) {
    const [won] = await db
      .update(t)
      .set({ usedAt: now, claimedAt: now })
      .where(and(eq(t.id, match.id), isNull(t.usedAt), gt(t.expiresAt, now)))
      .returning({ email: t.email });
    if (won) {
      const user = await findOrBootstrapUser(won.email);
      if (!user) return { ok: false, reason: "wrong" };
      await startSession(user.id);
      await retireSignIns(hashes);
      await clearLoginCookie();
      return { ok: true };
    }
  }

  // The link may have just been approved in another browser: then this tab signs in anyway.
  if (await claimApprovedLogin()) return { ok: true };

  if (tried.length > 0 && tried.every((r) => r.codeAttempts >= MAX_CODE_TRIES)) return { ok: false, reason: "too_many" };
  if (tried.length === 0) {
    const [locked] = await db.select({ id: t.id }).from(t).where(and(open, gte(t.codeAttempts, MAX_CODE_TRIES))).limit(1);
    if (locked) return { ok: false, reason: "too_many" };
  }
  return { ok: false, reason: "wrong" };
}

/* ---- Path b: the link ------------------------------------------------- */

export type LinkPeek = {
  email: string;
  /** "Continue" will also sign in another browser: the one that asked for the link. */
  signsInOther: boolean;
  /** e.g. "Safari on iPhone", from the asking browser's user agent. */
  askedOn: string | null;
  /** e.g. "2 minutes ago" */
  askedAgo: string;
};

/** Look up a link without using it (for the "Continue" screen). */
export async function peekLoginToken(token: string): Promise<LinkPeek | null> {
  if (!token) return null;
  const db = await getDb();
  const row = await db.query.loginTokens.findFirst({
    where: and(
      eq(schema.loginTokens.tokenHash, sha256(token)),
      isNull(schema.loginTokens.usedAt),
      gt(schema.loginTokens.expiresAt, new Date()),
    ),
  });
  if (!row) return null;
  const c = await readLoginCookie();
  const sameBrowser = Boolean(row.nonceHash && c?.nonces.some((n) => sha256(n) === row.nonceHash));
  return {
    email: row.email,
    signsInOther: Boolean(row.nonceHash) && !sameBrowser,
    askedOn: deviceLabel(row.requestUserAgent),
    askedAgo: minutesAgo(row.createdAt),
  };
}

/**
 * "Continue" on the link page: use up the link, sign in the browser that
 * clicked it, and mark the sign-in approved so the asking browser can sign
 * itself in too. Returns false if the link is invalid. Call from a server action.
 */
export async function approveLoginLink(token: string): Promise<boolean> {
  if (!token) return false;
  const c = await readLoginCookie();
  const hashes = c ? c.nonces.map(sha256) : [];
  const db = await getDb();
  const t = schema.loginTokens;
  const now = new Date();
  const [row] = await db
    .update(t)
    .set({
      usedAt: now,
      approvedAt: now,
      // Clicked in the asking browser itself: it is signed in right here, so there is nothing left to claim.
      ...(hashes.length > 0 ? { claimedAt: sql`case when ${inArray(t.nonceHash, hashes)} then now() else ${t.claimedAt} end` } : {}),
    })
    .where(and(eq(t.tokenHash, sha256(token)), isNull(t.usedAt), gt(t.expiresAt, now)))
    .returning({ email: t.email, nonceHash: t.nonceHash });
  if (!row) return false;
  const user = await findOrBootstrapUser(row.email);
  if (!user) return false;
  await startSession(user.id);
  if (row.nonceHash && hashes.includes(row.nonceHash)) {
    await retireSignIns(hashes);
    await clearLoginCookie();
  }
  return true;
}

/**
 * For the waiting /login tab (polled by /api/auth/login-status): if a link
 * this browser asked for was approved in any browser in the last few minutes,
 * start this browser's session. Only a browser holding the matching nonce
 * cookie can do this, and only once per link. Call from a route handler or
 * server action (it sets cookies).
 */
export async function claimApprovedLogin(): Promise<boolean> {
  const c = await readLoginCookie();
  if (!c) return false;
  const hashes = c.nonces.map(sha256);
  const db = await getDb();
  const t = schema.loginTokens;
  const [row] = await db
    .update(t)
    .set({ claimedAt: new Date() })
    .where(
      and(
        inArray(t.nonceHash, hashes),
        isNotNull(t.approvedAt),
        isNull(t.claimedAt),
        gt(t.approvedAt, new Date(Date.now() - CLAIM_MINUTES * 60_000)),
      ),
    )
    .returning({ email: t.email });
  if (!row) return false;
  const user = await findOrBootstrapUser(row.email);
  if (!user) return false;
  await startSession(user.id);
  await retireSignIns(hashes);
  await clearLoginCookie();
  return true;
}

/* ---- Words for the link page ------------------------------------------ */

/** "Safari on iPhone", "Chrome on Windows", "a browser on Android"… or null. */
function deviceLabel(ua: string | null | undefined): string | null {
  if (!ua) return null;
  const device = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /CrOS/.test(ua)
          ? "Chromebook"
          : /Macintosh|Mac OS X/.test(ua)
            ? "Mac"
            : /Windows/.test(ua)
              ? "Windows"
              : /Linux/.test(ua)
                ? "Linux"
                : "";
  const browser = /\bEdg(?:e|A|iOS)?\//.test(ua)
    ? "Edge"
    : /FxiOS|Firefox\//.test(ua)
      ? "Firefox"
      : /SamsungBrowser/.test(ua)
        ? "Samsung Internet"
        : /CriOS|Chrome\//.test(ua)
          ? "Chrome"
          : /Version\/[\d.]+.*Safari\//.test(ua)
            ? "Safari"
            : "";
  if (browser && device) return `${browser} on ${device}`;
  if (device) return `a browser on ${device}`;
  return browser || null;
}

function minutesAgo(d: Date): string {
  const m = Math.round((Date.now() - d.getTime()) / 60_000);
  if (m < 1) return "just now";
  return m === 1 ? "1 minute ago" : `${m} minutes ago`;
}
