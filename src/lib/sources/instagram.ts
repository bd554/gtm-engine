/**
 * Instagram weekly numbers through Meta's official API.
 * Read only: the account's own profile, posts and post insights.
 *
 * Two kinds of token work:
 * - Meta "Unified login" system-user tokens (start with "EAA"): never expire,
 *   read through graph.facebook.com using the Instagram account's id, which is
 *   looked up from the token.
 * - Instagram Login tokens (start with "IG"): last 60 days, read through
 *   graph.instagram.com/me and refreshed weekly into the secrets table.
 *
 * Tokens: INSTAGRAM_TOKENS in the environment, "yourbrand=TOKEN;yourname=TOKEN"
 * (handle=token pairs). One system-user token that covers several accounts can
 * be used for each of their handles.
 */
import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "../env";

const IG_BASE = "https://graph.instagram.com/v22.0";
const FB_BASE = "https://graph.facebook.com/v22.0";
/** Refresh an Instagram Login token once it's this old (Meta allows it after 24 h; it lasts 60 days). */
const REFRESH_AFTER_DAYS = 7;

export type IgMedia = {
  id: string;
  caption: string;
  mediaType: string;
  productType: string;
  postedAt: Date;
  permalink: string;
  likes: number | null;
  comments: number | null;
  reach: number | null;
  views: number | null;
  saves: number | null;
  shares: number | null;
};

export type IgAccountPull = {
  handle: string;
  username: string;
  followers: number | null;
  profileViews: number | null;
  /** All posts on the account, and when the newest one went up (to tell "no recent posts" from a failed pull). */
  totalPosts: number | null;
  latestPostAt: Date | null;
  media: IgMedia[];
};

/** Handles with a token, from INSTAGRAM_TOKENS ("handle=token;handle=token"). */
export function instagramHandles(): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (env.instagramTokens ?? "").split(/[;\n]+/)) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const handle = part.slice(0, i).trim().replace(/^@/, "").toLowerCase();
    const token = part.slice(i + 1).trim();
    if (handle && token) out.set(handle, token);
  }
  return out;
}

/** Instagram Login tokens start with "IG"; Meta (Facebook Login / system user) tokens with "EAA". */
const isInstagramLogin = (token: string) => /^IG/.test(token);

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok || json.error) throw new Error(`Instagram ${res.status}: ${json.error?.message ?? "request failed"}`);
  return json;
}

/**
 * The current token for a handle. Meta system-user tokens never expire, so
 * Vercel's is used as it is. An Instagram Login token is refreshed when due;
 * the refreshed one is kept per Vercel token, so pasting a new token in Vercel
 * starts fresh.
 */
async function tokenFor(handle: string, fromEnv: string): Promise<string> {
  if (!isInstagramLogin(fromEnv)) return fromEnv;
  const db = await getDb();
  const key = `instagram:${handle}:${fromEnv.slice(-8)}`;
  const row = await db.query.secrets.findFirst({ where: eq(schema.secrets.key, key) });
  const token = row?.value || fromEnv;
  const age = row ? Date.now() - row.updatedAt.getTime() : Infinity;
  if (age < REFRESH_AFTER_DAYS * 86_400_000) return token;
  try {
    const r = await get<{ access_token?: string }>(
      `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`,
    );
    const fresh = r.access_token || token;
    await db
      .insert(schema.secrets)
      .values({ key, value: fresh })
      .onConflictDoUpdate({ target: schema.secrets.key, set: { value: fresh, updatedAt: new Date() } });
    return fresh;
  } catch {
    return token; // a failed refresh keeps the old token; the run still tries it
  }
}

/**
 * The Instagram account id a Meta token can read for this handle. Candidates
 * come from the token itself (debug_token) and from Facebook Pages it can see;
 * each is checked by asking for its username.
 */
async function igUserId(handle: string, token: string): Promise<string> {
  const t = encodeURIComponent(token);
  const ids = new Set<string>();
  const why: string[] = [];
  const reason = (err: unknown) => (err instanceof Error ? err.message.replace(/^Instagram \d+: /, "") : "failed").slice(0, 120);
  try {
    const d = await get<{ data?: { granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(
      `${FB_BASE}/debug_token?input_token=${t}&access_token=${t}`,
    );
    const scopes = d.data?.granular_scopes ?? [];
    for (const s of scopes) if (s.scope.startsWith("instagram")) for (const id of s.target_ids ?? []) ids.add(id);
    why.push(`token permissions: ${scopes.map((s) => s.scope).join(", ") || "none"}`);
  } catch (err) {
    why.push(`token check: ${reason(err)}`); // not every token may read its own details; the other routes still work
  }
  try {
    const p = await get<{ data?: { instagram_business_account?: { id: string } }[] }>(
      `${FB_BASE}/me/accounts?fields=instagram_business_account&limit=50&access_token=${t}`,
    );
    for (const pg of p.data ?? []) if (pg.instagram_business_account?.id) ids.add(pg.instagram_business_account.id);
  } catch {
    // no Facebook Pages shared, which is fine
  }

  const seen: string[] = [];
  let readable = "";
  for (const id of ids) {
    try {
      const u = await get<{ username?: string }>(`${FB_BASE}/${id}?fields=username&access_token=${t}`);
      const name = (u.username ?? "").toLowerCase();
      if (name === handle) return id;
      if (name) seen.push(`@${name}`);
      readable ||= id;
    } catch (err) {
      why.push(`account ${id}: ${reason(err)}`); // this token can't read that account
    }
  }
  // Ask Instagram for the handle's real id (business discovery, through an account the token can read), then try that.
  if (readable) {
    try {
      const b = await get<{ business_discovery?: { id?: string } }>(
        `${FB_BASE}/${readable}?fields=${encodeURIComponent(`business_discovery.username(${handle}){id}`)}&access_token=${t}`,
      );
      const real = b.business_discovery?.id;
      if (real && !ids.has(real)) {
        try {
          const u = await get<{ username?: string }>(`${FB_BASE}/${real}?fields=username&access_token=${t}`);
          if ((u.username ?? "").toLowerCase() === handle) return real;
        } catch (err) {
          why.push(`real id ${real}: ${reason(err)}`);
        }
      } else if (real) why.push(`real id ${real} (already tried)`);
    } catch (err) {
      why.push(`lookup: ${reason(err)}`);
    }
  }
  throw new Error(
    `This token can't read @${handle}${seen.length ? ` (it can read ${seen.join(", ")})` : ""}. Generate the token with that Instagram account shared. [${why.join(" | ")}]`,
  );
}

type Insight = { name: string; values?: { value: number }[]; total_value?: { value: number } };
const insightValue = (data: Insight[], name: string): number | null => {
  const m = data.find((d) => d.name === name);
  const v = m?.total_value?.value ?? m?.values?.[0]?.value;
  return typeof v === "number" ? v : null;
};

async function mediaInsights(base: string, id: string, token: string, productType: string): Promise<Insight[]> {
  const sets = productType === "REELS" ? ["reach,saved,shares,views", "reach,saved"] : ["reach,saved,shares,views", "reach,saved", "reach"];
  for (const metric of sets) {
    try {
      const r = await get<{ data: Insight[] }>(`${base}/${id}/insights?metric=${metric}&access_token=${encodeURIComponent(token)}`);
      return r.data ?? [];
    } catch {
      // an older post or a media type without that metric: try a smaller set
    }
  }
  return [];
}

type MediaList = {
  data: { id: string; caption?: string; media_type?: string; media_product_type?: string; timestamp: string; permalink?: string; like_count?: number; comments_count?: number }[];
};

/** One account's profile and its posts from the last `days` days, with their numbers. */
export async function pullInstagram(handle: string, envToken: string, days = 30): Promise<IgAccountPull> {
  const token = await tokenFor(handle, envToken);
  const igLogin = isInstagramLogin(token);
  const base = igLogin ? IG_BASE : FB_BASE;
  const node = igLogin ? "me" : await igUserId(handle, token);
  const t = encodeURIComponent(token);

  const me = await get<{ username?: string; followers_count?: number; media_count?: number }>(`${base}/${node}?fields=username,followers_count,media_count&access_token=${t}`);

  const since = Math.floor((Date.now() - days * 86_400_000) / 1000);
  const fields = "id,caption,media_type,media_product_type,timestamp,permalink,like_count,comments_count";
  let list: MediaList;
  try {
    list = await get<MediaList>(`${base}/${node}/media?fields=${fields}&limit=50&since=${since}&access_token=${t}`);
  } catch {
    list = await get<MediaList>(`${base}/${node}/media?fields=${fields}&limit=50&access_token=${t}`); // no date filter; filtered below
  }

  let latestPostAt: Date | null = list.data?.[0]?.timestamp ? new Date(list.data[0].timestamp) : null;
  if (!latestPostAt) {
    try {
      const last = await get<MediaList>(`${base}/${node}/media?fields=timestamp&limit=1&access_token=${t}`);
      latestPostAt = last.data?.[0]?.timestamp ? new Date(last.data[0].timestamp) : null;
    } catch {
      latestPostAt = null;
    }
  }

  const media: IgMedia[] = [];
  for (const m of list.data ?? []) {
    const posted = new Date(m.timestamp);
    if (Number.isNaN(posted.getTime()) || posted.getTime() < since * 1000) continue;
    const ins = await mediaInsights(base, m.id, token, m.media_product_type ?? "");
    media.push({
      id: m.id,
      caption: m.caption ?? "",
      mediaType: m.media_type ?? "",
      productType: m.media_product_type ?? "",
      postedAt: posted,
      permalink: m.permalink ?? "",
      likes: m.like_count ?? null,
      comments: m.comments_count ?? null,
      reach: insightValue(ins, "reach"),
      views: insightValue(ins, "views"),
      saves: insightValue(ins, "saved"),
      shares: insightValue(ins, "shares"),
    });
  }

  // Profile views over the last 7 days (total). Not every account has it; skip quietly.
  let profileViews: number | null = null;
  try {
    const until = Math.floor(Date.now() / 1000);
    const r = await get<{ data: Insight[] }>(
      `${base}/${node}/insights?metric=profile_views&period=day&metric_type=total_value&since=${until - 7 * 86_400}&until=${until}&access_token=${t}`,
    );
    profileViews = insightValue(r.data ?? [], "profile_views");
  } catch {
    profileViews = null;
  }

  return {
    handle,
    username: (me.username ?? handle).toLowerCase(),
    followers: me.followers_count ?? null,
    profileViews,
    totalPosts: me.media_count ?? null,
    latestPostAt: latestPostAt && !Number.isNaN(latestPostAt.getTime()) ? latestPostAt : null,
    media,
  };
}
