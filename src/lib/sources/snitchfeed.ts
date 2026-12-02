/**
 * SnitchFeed: reads new mentions (public LinkedIn / Reddit / X posts that our
 * SnitchFeed topics matched) so the hourly run can store them as `signals`.
 *
 * Read-only. Listing an organisation's own mentions and topics costs no
 * SnitchFeed credits (their docs: "Organization data (no credits)"). This file
 * never calls the credit-metered /v1/data/* search endpoints and never changes
 * anything in the SnitchFeed account.
 *
 * API facts used here come from SnitchFeed's public OpenAPI spec
 * (https://api.snitchfeed.com/v1/openapi.json):
 * - base https://api.snitchfeed.com/v1, `Authorization: Bearer sf_api_...`
 *   (an organisation API key from SnitchFeed → Integrations → API keys,
 *   with the `mentions:read` scope);
 * - GET /v1/mentions?limit=1..100&sort=newest&dateFrom=<ISO>&cursor=...
 *   → { requestId, mentions: Mention[], meta: { hasMore, nextCursor? } };
 * - GET /v1/topics → { requestId, topics: [{ id: "lis_...", name, status, ... }] };
 * - rate limits: 60 requests/min for org data, at most 2 in flight;
 *   429 carries `Retry-After`;
 * - errors: { requestId, error: { code, message } }.
 *
 * Failures never throw: every exported function returns { ok: false, error }.
 */
import "server-only";
import { z } from "zod";
import { env } from "../env";

/** A mention mapped to the `signals` table shape (without status fields). */
export type SignalDraft = {
  source: "snitchfeed";
  platform: "linkedin" | "reddit" | "x" | "hn" | "web" | "other";
  externalId: string;
  url: string;
  author: string;
  authorUrl: string;
  title: string;
  text: string;
  postedAt: Date | null;
  query: string;
  sourceScore: number | null;
  raw: Record<string, unknown>;
};

export type FetchMentionsResult =
  | { ok: true; mentions: SignalDraft[]; pages: number; warning?: string }
  | { ok: false; error: string };

const REQUEST_TIMEOUT_MS = 10_000;
/** Hard cap on pages per run, so the hourly job stays short (100 mentions a page). */
const MAX_PAGES = 3;

/* ------------------------------------------------------------------ */
/* Response shapes (lenient: unknown extra fields are fine)            */
/* ------------------------------------------------------------------ */

/** An id given as text or as a number (SnitchFeed uses both: "men_..." and 123). */
const IdLike = z.union([z.string(), z.number()]).transform((v) => String(v).trim());

const MentionsPage = z.looseObject({
  mentions: z.array(z.unknown()),
  meta: z
    .looseObject({ hasMore: z.boolean().optional().catch(undefined), nextCursor: IdLike.nullish().catch(undefined) })
    .nullish()
    .catch(undefined),
});

const TopicsResponse = z.looseObject({
  topics: z.array(z.looseObject({ id: IdLike, name: z.string().nullish().catch(undefined) })),
});

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

function apiRoot(): string {
  // env.snitchfeedApiBase defaults to https://api.snitchfeed.com (no /v1).
  const base = env.snitchfeedApiBase.replace(/\/$/, "");
  return base.endsWith("/v1") ? base : `${base}/v1`;
}

type GetResult = { ok: true; json: unknown } | { ok: false; error: string; status?: number };

/**
 * One GET against the SnitchFeed API. The only place that knows the URL layout
 * and auth header.
 *
 * VERIFY: with a real key, check that `curl -H "Authorization: Bearer $SNITCHFEED_API_KEY"
 * https://api.snitchfeed.com/v1/mentions?limit=1` returns 200 with `mentions` and
 * `meta`, and that the key has the `mentions:read` scope (403 otherwise).
 */
async function snitchGet(path: string, params: Record<string, string | undefined>): Promise<GetResult> {
  if (!env.snitchfeedApiKey) return { ok: false, error: "SNITCHFEED_API_KEY is not set." };
  const url = new URL(`${apiRoot()}${path}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: { authorization: `Bearer ${env.snitchfeedApiKey}`, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return { ok: false, error: timedOut ? `SnitchFeed did not answer within ${REQUEST_TIMEOUT_MS / 1000} s.` : "Could not reach SnitchFeed." };
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok) {
    const apiError = (json as { error?: { code?: string; message?: string } } | null)?.error;
    const detail = apiError?.message ? `: ${String(apiError.message).slice(0, 200)}` : "";
    if (res.status === 401) return { ok: false, status: 401, error: `SnitchFeed rejected the API key${detail}` };
    if (res.status === 403) return { ok: false, status: 403, error: `The SnitchFeed key lacks the mentions:read scope${detail}` };
    if (res.status === 429) {
      const wait = res.headers.get("retry-after");
      return { ok: false, status: 429, error: `SnitchFeed rate limit hit${wait ? `; retry after ${wait} s` : ""}.` };
    }
    return { ok: false, status: res.status, error: `SnitchFeed returned ${res.status}${detail}` };
  }
  return { ok: true, json };
}

/* ------------------------------------------------------------------ */
/* Mapping                                                             */
/* ------------------------------------------------------------------ */
/*
 * The live API doesn't match the OpenAPI spec exactly. Checked on real data:
 * `ai.sentiment` is a number, not "positive" / "negative" /
 * "neutral", and `ai.fitScore` is 0-1, not 0-100. SnitchFeed's own tools also
 * use numeric topic ids (123), flat `aiFitScore` / `aiSentiment` fields and
 * `snitchfeed_url`. So every field is read leniently, from any of these shapes,
 * and a wrong type in an optional field just leaves that field empty. A
 * mention is skipped only when it has no id, or neither a link nor any text.
 */

type Obj = Record<string, unknown>;

function asObj(v: unknown): Obj | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;
}

/** Text from a string or a number; null, objects and anything else read as "". */
function asStr(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
}

/** The first non-empty text among the candidates. */
function firstStr(...vals: unknown[]): string {
  for (const v of vals) {
    const s = asStr(v);
    if (s) return s;
  }
  return "";
}

/** A number, or a numeric string. */
function asNum(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
}

/** A list of short strings (numbers kept as text, anything else dropped). */
function asStrList(v: unknown, max: number, len: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => asStr(x).slice(0, len))
    .filter(Boolean)
    .slice(0, max);
}

/** An ISO date string, or epoch seconds / milliseconds (as a number or numeric text). */
function asDate(v: unknown): Date | null {
  const n = asNum(v);
  const d = n !== null ? new Date(n < 1e12 ? n * 1000 : n) : typeof v === "string" && v.trim() ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

/** An author given as a plain name or as an object with a name and a profile link. */
function asAuthor(v: unknown): { name: string; url: string } {
  const o = asObj(v);
  if (!o) return { name: asStr(v), url: "" };
  return {
    name: firstStr(o.name, o.displayName, o.fullName, o.handle, o.username),
    url: firstStr(o.url, o.profileUrl, o.authorUrl),
  };
}

/** Engagement counters: numeric values only, a few short keys. */
function asCounters(v: unknown): Record<string, number> | null {
  const o = asObj(v);
  if (!o) return null;
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(o).slice(0, 10)) {
    const n = asNum(x);
    if (n !== null) out[k.slice(0, 40)] = n;
  }
  return Object.keys(out).length ? out : null;
}

function mapPlatform(p: string | null | undefined): SignalDraft["platform"] {
  switch ((p ?? "").toLowerCase()) {
    case "linkedin":
      return "linkedin";
    case "reddit":
      return "reddit";
    case "twitter":
    case "x":
      return "x";
    case "hackernews":
    case "hn":
      return "hn";
    default:
      return "other"; // bluesky and anything new
  }
}

/**
 * SnitchFeed's AI fit score, as 0-1. The OpenAPI spec says `ai.fitScore` is
 * 0-100, but real scores come as 0-1 (e.g. 0.91), so values above 1 are read
 * as 0-100 and the rest as already 0-1.
 */
function normScore(n: number | null): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  const v = n > 1 ? n / 100 : n;
  return Math.max(0, Math.min(1, Math.round(v * 1000) / 1000));
}

/** `raw` is kept well under 20 KB; this is the last guard. */
const RAW_MAX_BYTES = 20_000;

/** What a skipped mention looked like: key names and error paths only, never values. */
export type MentionProblem = { keys: string[]; contentKeys: string[] | null; problems: string[] };

export type ParsedMention = { ok: true; signal: SignalDraft } | ({ ok: false } & MentionProblem);

/** "null", "array", "empty string", ... for error messages (a type, never the value). */
function kindOf(v: unknown, present: boolean): string {
  if (!present || v === undefined) return "missing";
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "string") return v.trim() ? "string" : "empty string";
  return typeof v;
}

/** Key names, made safe to log (odd characters replaced, length capped). */
function keyNames(o: Obj | null): string[] {
  return o ? Object.keys(o).map((k) => k.replace(/[^\w.$-]/g, "?").slice(0, 40)) : [];
}

/**
 * One mention from GET /v1/mentions → a signal, or why it can't be one.
 * Accepts the REST shape (nested `ai` with a numeric sentiment and a 0-1 or
 * 0-100 fit score, `snitchfeedUrl`) and the shape SnitchFeed's own tools use
 * (numeric topic ids, flat `aiFitScore` / `aiSentiment`, `snitchfeed_url`).
 */
export function parseMention(item: unknown, topicNames: Map<string, string>): ParsedMention {
  const m = asObj(item);
  if (!m) return { ok: false, keys: [], contentKeys: null, problems: [`(mention): expected an object, got ${kindOf(item, true)}`] };

  const content = asObj(m.content) ?? asObj(m.post);
  const c: Obj = content ?? {};
  const ai: Obj = asObj(m.ai) ?? {};
  const author = asAuthor(c.author ?? m.author);

  const externalId = asStr(m.id).slice(0, 200);
  const url = firstStr(c.url, c.permalink, m.url).slice(0, 2000);
  const text = firstStr(c.text, c.body, m.text).slice(0, 10_000);
  const title = firstStr(c.title, m.title).slice(0, 500);

  const problems: string[] = [];
  if (!externalId) problems.push(`id: expected a string or number, got ${kindOf(m.id, "id" in m)}`);
  if (!url && !text && !title) {
    problems.push(
      content
        ? "content.url, content.text: no link and no text"
        : `content: expected an object with url or text, got ${kindOf(m.content, "content" in m)} (and no top-level url or text)`,
    );
  }
  if (problems.length) return { ok: false, keys: keyNames(m), contentKeys: content ? keyNames(content) : null, problems };

  const topicObj = asObj(m.topic);
  const topicId = firstStr(m.topicId, m.listenerId, topicObj?.id).slice(0, 100);
  const topic = topicNames.get(topicId) || firstStr(topicObj?.name, m.topicName) || topicId;
  const keywords = asStrList(m.keywords, 10, 100);
  const query = [topic, keywords.length ? `keywords: ${keywords.join(", ")}` : ""].filter(Boolean).join(" · ");

  const fitScore = asNum(ai.fitScore ?? m.aiFitScore ?? m.fitScore);
  const sentimentRaw = ai.sentiment ?? m.aiSentiment;
  const sentiment = typeof sentimentRaw === "number" && Number.isFinite(sentimentRaw) ? sentimentRaw : asStr(sentimentRaw).slice(0, 40) || null;
  const intentTags = asStrList(ai.intentTags ?? m.aiIntentTags, 20, 60);
  const summary = firstStr(ai.summary, m.aiIntentSummary, m.aiSummary).slice(0, 1000);
  const language = firstStr(ai.language, m.aiLanguage).slice(0, 20);
  const hasAi = fitScore !== null || sentiment !== null || intentTags.length > 0 || Boolean(summary) || Boolean(language);
  const dateFound = asDate(m.dateFound);

  let raw: Record<string, unknown> = {
    topicId,
    keywords,
    dateFound: dateFound ? dateFound.toISOString() : null,
    subreddit: firstStr(c.subreddit, m.subreddit).slice(0, 100) || null,
    engagement: asCounters(c.engagement ?? m.engagement),
    ai: hasAi ? { fitScore, sentiment, intentTags, summary: summary || null, language: language || null } : null,
    snitchfeedUrl: firstStr(m.snitchfeedUrl, m.snitchfeed_url).slice(0, 500) || null,
  };
  if (new TextEncoder().encode(JSON.stringify(raw)).length > RAW_MAX_BYTES) raw = { topicId, truncated: true };

  return {
    ok: true,
    signal: {
      source: "snitchfeed",
      platform: mapPlatform(firstStr(m.platform, c.platform)),
      externalId,
      url,
      author: author.name.slice(0, 200),
      authorUrl: firstStr(c.authorUrl, author.url, m.authorUrl).slice(0, 2000),
      title,
      text,
      postedAt: asDate(m.datePublished ?? m.publishedAt) ?? dateFound,
      query: query.slice(0, 500),
      sourceScore: normScore(fitScore),
      raw,
    },
  };
}

/** The run note for skipped mentions: counts, key names and error paths only. */
function skippedNote(count: number, first: MentionProblem | null): string {
  const list = (keys: string[]) => (keys.length > 40 ? `${keys.slice(0, 40).join(", ")}, +${keys.length - 40} more` : keys.join(", "));
  const head = `${count} mention(s) had an unexpected shape and were skipped.`;
  if (!first) return head;
  const parts = [`keys [${list(first.keys)}]`];
  if (first.contentKeys) parts.push(`content keys [${list(first.contentKeys)}]`);
  parts.push(`problems: ${first.problems.join("; ")}`);
  return `${head} First skipped one: ${parts.join("; ")}.`.slice(0, 900);
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/** Topic id → name, for the `query` column. Failure just means ids are shown instead. */
async function topicNames(): Promise<Map<string, string>> {
  const r = await snitchGet("/topics", {});
  if (!r.ok) return new Map();
  const parsed = TopicsResponse.safeParse(r.json);
  if (!parsed.success) return new Map();
  return new Map(parsed.data.topics.map((t) => [t.id, t.name ?? t.id]));
}

/**
 * Mentions published since `since`, newest first, at most `limit` (and at most
 * MAX_PAGES requests). The caller drops ones it already has (signals are unique
 * on source + externalId), so overlapping windows are fine.
 */
export async function fetchNewMentions(opts: { since: Date; limit: number }): Promise<FetchMentionsResult> {
  if (!env.snitchfeedApiKey) return { ok: false, error: "SNITCHFEED_API_KEY is not set." };
  const limit = Math.max(1, Math.min(300, Math.floor(opts.limit)));
  try {
    const names = await topicNames();
    const out: SignalDraft[] = [];
    let cursor: string | undefined;
    let pages = 0;
    let skippedBad = 0;
    let firstSkipped: MentionProblem | null = null;
    while (out.length < limit && pages < MAX_PAGES) {
      // VERIFY: query parameter names (limit, sort, status, dateFrom, cursor) per the OpenAPI spec.
      const r = await snitchGet("/mentions", {
        limit: String(Math.min(100, limit - out.length)),
        sort: "newest",
        status: "ready",
        dateFrom: opts.since.toISOString(),
        cursor,
      });
      if (!r.ok) {
        // Keep what the earlier pages returned; report the failure.
        if (pages > 0) return { ok: true, mentions: out, pages, warning: r.error };
        return { ok: false, error: r.error };
      }
      pages += 1;
      const page = MentionsPage.safeParse(r.json);
      if (!page.success) {
        const msg = "SnitchFeed's answer didn't have the expected `mentions` list (the API may have changed).";
        return pages > 1 ? { ok: true, mentions: out, pages, warning: msg } : { ok: false, error: msg };
      }
      for (const item of page.data.mentions) {
        const parsed = parseMention(item, names);
        if (parsed.ok) {
          out.push(parsed.signal);
        } else {
          skippedBad += 1;
          firstSkipped ??= { keys: parsed.keys, contentKeys: parsed.contentKeys, problems: parsed.problems };
        }
      }
      const next = page.data.meta?.nextCursor || undefined;
      if (!page.data.meta?.hasMore || !next) break;
      cursor = next;
    }
    return {
      ok: true,
      mentions: out.slice(0, limit),
      pages,
      warning: skippedBad ? skippedNote(skippedBad, firstSkipped) : undefined,
    };
  } catch (err) {
    return { ok: false, error: `SnitchFeed fetch failed: ${err instanceof Error ? err.message.slice(0, 200) : "unknown error"}` };
  }
}
