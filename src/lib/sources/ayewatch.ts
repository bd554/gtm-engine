/**
 * AyeWatch: the app talks to AyeWatch with AYEWATCH_API_KEY, so an admin
 * pastes one key and the app does the rest:
 * - points AyeWatch's webhook at /api/webhooks/ayewatch;
 * - reads the webhook signing secret from AyeWatch when it needs it (kept in
 *   memory only, never stored or returned);
 * - lists, creates, pauses and resumes monitors for Claude via /api/agent/ayewatch.
 *
 * API facts (https://ayewatch.ai/documentation):
 * - base https://ayewatch.ai/api/v1, `Authorization: Bearer aw_live_...`;
 * - topics: GET /topics?page&page_size (max 100) → {data: [...], pagination: {has_more}},
 *   POST /topics, GET|PUT /topics/:id ({is_active} pauses or resumes);
 * - webhook: PUT /webhook {webhook_url, is_active?} answers with the `secret`;
 *   GET /webhook reads it back. Setting or changing the URL emails the owner.
 *
 * Failures never throw: functions return { ok: false, status, error }.
 */
import "server-only";
import { env } from "../env";

const API = "https://ayewatch.ai/api/v1";

export type AwResult<T = unknown> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string };

export function ayewatchEnabled(): boolean {
  return Boolean(env.ayewatchApiKey);
}

/** The address AyeWatch should post to. */
export function ayewatchHookUrl(): string {
  return `${env.appUrl}/api/webhooks/ayewatch`;
}

/** Replace every secret-looking field with "[hidden]", so nothing secret leaves the app. */
export function redact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, /secret|token|api_?key|signature/i.test(k) ? "[hidden]" : redact(x)]),
    );
  }
  return v;
}

export async function awCall<T = unknown>(method: "GET" | "POST" | "PUT", path: string, body?: unknown, timeoutMs = 15_000): Promise<AwResult<T>> {
  const key = env.ayewatchApiKey;
  if (!key) return { ok: false, status: 503, error: "AYEWATCH_API_KEY is not set on the server." };
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (err) {
    return { ok: false, status: 0, error: `Network problem: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300) };
  }
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { body: text.slice(0, 1000) };
  }
  if (!res.ok) {
    const e = (json as { error?: unknown; message?: unknown }) ?? {};
    const inner = e.error && typeof e.error === "object" ? (e.error as { message?: unknown }).message : undefined;
    const msg =
      typeof e.error === "string" ? e.error
      : typeof inner === "string" ? inner
      : typeof e.message === "string" ? e.message
      : JSON.stringify(redact(json)).slice(0, 500);
    return { ok: false, status: res.status, error: `AyeWatch HTTP ${res.status}: ${msg}`.replaceAll(key, "[hidden]") };
  }
  return { ok: true, status: res.status, data: json as T };
}

/** The webhook object, wherever AyeWatch puts it ({data: {...}} or flat). */
function webhookOf(v: unknown): Record<string, unknown> {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const d = o.data && typeof o.data === "object" && !Array.isArray(o.data) ? (o.data as Record<string, unknown>) : o;
  return (d.webhook && typeof d.webhook === "object" ? (d.webhook as Record<string, unknown>) : d) ?? {};
}

function secretOf(v: unknown): string {
  const w = webhookOf(v);
  for (const k of ["secret", "webhook_secret", "signing_secret"]) if (typeof w[k] === "string" && w[k]) return w[k] as string;
  return "";
}

let cached: { secret: string; at: number } | null = null;
const SECRET_TTL_MS = 30 * 60_000;

/**
 * The webhook signing secret: AYEWATCH_WEBHOOK_SECRET if set, else read from
 * AyeWatch (cached in memory for 30 minutes; `fresh` skips the cache, for when
 * the secret was rotated).
 */
export async function webhookSecret(fresh = false): Promise<string> {
  if (env.ayewatchWebhookSecret) return env.ayewatchWebhookSecret;
  if (!fresh && cached && Date.now() - cached.at < SECRET_TTL_MS) return cached.secret;
  const r = await awCall("GET", "/webhook", undefined, 4_000);
  const secret = r.ok ? secretOf(r.data) : "";
  if (secret) cached = { secret, at: Date.now() };
  return secret;
}

/** Point AyeWatch's webhook at this app (and turn delivery on). The secret is kept in memory, not returned. */
export async function setWebhook(url = ayewatchHookUrl()): Promise<AwResult> {
  const r = await awCall("PUT", "/webhook", { webhook_url: url, is_active: true });
  if (!r.ok) return r;
  const secret = secretOf(r.data);
  if (secret) cached = { secret, at: Date.now() };
  return { ok: true, status: r.status, data: { ...((redact(webhookOf(r.data)) as object) ?? {}), secretReceived: Boolean(secret) } };
}

export async function getWebhook(): Promise<AwResult> {
  const r = await awCall("GET", "/webhook");
  if (!r.ok) return r;
  return { ok: true, status: r.status, data: { ...((redact(webhookOf(r.data)) as object) ?? {}), secretReadable: Boolean(secretOf(r.data)) } };
}

export type AwTopic = { id: number | string; name?: string; description?: string; interval?: string; is_active?: boolean; created_at?: string };

export async function listTopics(): Promise<AwResult<AwTopic[]>> {
  const all: AwTopic[] = [];
  for (let page = 1; page <= 10; page++) {
    const r = await awCall<{ data?: AwTopic[]; topics?: AwTopic[]; pagination?: { has_more?: boolean } }>("GET", `/topics?page=${page}&page_size=100`);
    if (!r.ok) return r;
    const rows = r.data.data ?? r.data.topics ?? (Array.isArray(r.data) ? (r.data as AwTopic[]) : []);
    all.push(...rows);
    if (!r.data.pagination?.has_more) break;
  }
  return { ok: true, status: 200, data: all };
}
