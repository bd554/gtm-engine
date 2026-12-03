/**
 * Machine access for the API: Claude's pushes (/api/ingest/*, /api/agent/*)
 * use `Authorization: Bearer <INGEST_API_KEY>`; the scheduler (/api/cron/*)
 * uses `Authorization: Bearer <CRON_SECRET>` (the header Vercel Cron sends too).
 */
import "server-only";
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "./env";
import { AUTH_ENABLED } from "./auth";

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function bearer(req: Request): string {
  const h = req.headers.get("authorization") ?? "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
}

/** Returns a 401/503 response when the request is not allowed, else null. In auth-disabled mode, skips the key check. */
export function checkIngestKey(req: Request): NextResponse | null {
  // In auth-disabled mode, the API is effectively open (no login required)
  // The ingest key is for agent authentication only - skip it when auth is disabled
  if (!AUTH_ENABLED) {
    return null;
  }
  if (!env.ingestApiKey) {
    return NextResponse.json({ error: "INGEST_API_KEY is not set on the server." }, { status: 503 });
  }
  return safeEqual(bearer(req), env.ingestApiKey)
    ? null
    : NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export function checkCronKey(req: Request): NextResponse | null {
  // In auth-disabled mode, the API is open
  if (!AUTH_ENABLED) {
    return null;
  }
  if (!env.cronSecret) {
    return NextResponse.json({ error: "CRON_SECRET is not set on the server." }, { status: 503 });
  }
  return safeEqual(bearer(req), env.cronSecret)
    ? null
    : NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

/** Who started a listener run: GitHub's hourly timer, Vercel's daily timer, or a backup scheduled task. */
export type RunTrigger = "github" | "vercel" | "task";

/**
 * For /api/cron/listeners: the scheduler's CRON_SECRET (GitHub Actions, Vercel
 * Cron), or the ingest key, which a backup scheduled task can use as a second timer.
 */
export function checkRunKey(req: Request): { by: RunTrigger } | { denied: NextResponse } {
  // In auth-disabled mode, accept any key (or no key)
  if (!AUTH_ENABLED) {
    const key = bearer(req);
    if (!key) return { by: "task" }; // No key = run as task
    if (env.cronSecret && safeEqual(key, env.cronSecret)) return { by: "vercel" };
    if (env.ingestApiKey && safeEqual(key, env.ingestApiKey)) return { by: "task" };
    return { by: "task" }; // In auth-disabled mode, accept anything
  }
  if (!env.cronSecret && !env.ingestApiKey) {
    return { denied: NextResponse.json({ error: "Neither CRON_SECRET nor INGEST_API_KEY is set on the server." }, { status: 503 }) };
  }
  const key = bearer(req);
  if (key && env.cronSecret && safeEqual(key, env.cronSecret)) {
    return { by: (req.headers.get("user-agent") ?? "").startsWith("vercel-cron") ? "vercel" : "github" };
  }
  if (key && env.ingestApiKey && safeEqual(key, env.ingestApiKey)) return { by: "task" };
  return { denied: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
}

/** Read a JSON body safely. */
export async function readJson<T = unknown>(req: Request): Promise<{ ok: true; data: T } | { ok: false; res: NextResponse }> {
  try {
    return { ok: true, data: (await req.json()) as T };
  } catch {
    return { ok: false, res: NextResponse.json({ error: "Body must be JSON." }, { status: 400 }) };
  }
}
