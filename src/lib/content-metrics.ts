/**
 * Content queries for the content calendar (/content) and the Inbound
 * dashboard (/inbound). All dates are IST.
 *
 * A post moves Idea (no date) → Planned (has a date; DB status "Scheduled",
 * and old Scripted/Shot/Edited rows count too) → Posted. On the calendar a
 * post sits on the day it went out (postedAt) once Posted, else on the day it
 * is planned for (scheduledFor). Posting itself stays manual.
 */
import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Post, PostMetric, SocialAccount } from "@/db/schema";
import { addDays, istDayStart, todayIST, toYmd, weekStart } from "./dates";
import { firstName, ownerLabel, PLATFORM_SHORT } from "./owners";
import { PLATFORMS, type Platform } from "./vocab";
import { engagementParts } from "@/components/content/fields";

/* ------------------------------------------------------------------ */
/* Accounts                                                            */
/* ------------------------------------------------------------------ */

export async function getAccounts(opts: { activeOnly?: boolean } = {}): Promise<SocialAccount[]> {
  try {
    const db = await getDb();
    return db
      .select()
      .from(schema.socialAccounts)
      .where(opts.activeOnly ? eq(schema.socialAccounts.active, true) : undefined)
      .orderBy(asc(schema.socialAccounts.sortOrder), asc(schema.socialAccounts.id));
  } catch (error) {
    console.error("getAccounts() database error:", error);
    return [];
  }
}

/** Each account's latest follower count from the weekly numbers, with the week it is from. */
export async function latestFollowers(): Promise<Map<number, { followers: number; week: string }>> {
  try {
    const db = await getDb();
    const rows = await db
      .selectDistinctOn([schema.accountSnapshots.accountId], {
        accountId: schema.accountSnapshots.accountId,
        followers: schema.accountSnapshots.followers,
        week: schema.accountSnapshots.weekStarting,
      })
      .from(schema.accountSnapshots)
      .where(isNotNull(schema.accountSnapshots.followers))
      .orderBy(schema.accountSnapshots.accountId, desc(schema.accountSnapshots.weekStarting), desc(schema.accountSnapshots.id));
    const map = new Map<number, { followers: number; week: string }>();
    for (const r of rows) if (typeof r.followers === "number") map.set(r.accountId, { followers: r.followers, week: r.week });
    return map;
  } catch (error) {
    console.error("latestFollowers() database error:", error);
    return new Map();
  }
}

/**
 * The account a post goes out from, by owner ("alex", "company") and
 * platform. If there is none yet it is created ("Alex on LinkedIn"); an
 * inactive one is switched back on, since someone is posting from it.
 */
export async function accountForPosting(owner: string, platform: Platform): Promise<SocialAccount> {
  const db = await getDb();
  const [found] = await db
    .select()
    .from(schema.socialAccounts)
    .where(and(eq(schema.socialAccounts.owner, owner), eq(schema.socialAccounts.platform, platform)))
    .orderBy(desc(schema.socialAccounts.active), asc(schema.socialAccounts.sortOrder), asc(schema.socialAccounts.id))
    .limit(1);
  if (found) {
    if (!found.active) {
      await db.update(schema.socialAccounts).set({ active: true }).where(eq(schema.socialAccounts.id, found.id));
      return { ...found, active: true };
    }
    return found;
  }
  const [{ maxSort }] = await db
    .select({ maxSort: sql<number>`coalesce(max(${schema.socialAccounts.sortOrder}), 0)::int` })
    .from(schema.socialAccounts);
  const [created] = await db
    .insert(schema.socialAccounts)
    .values({ platform, owner, label: `${ownerLabel(owner)} on ${PLATFORM_SHORT[platform] ?? platform}`, active: true, sortOrder: maxSort + 1 })
    .returning();
  return created;
}

/* ------------------------------------------------------------------ */
/* Posts                                                               */
/* ------------------------------------------------------------------ */

export type PostState = "idea" | "planned" | "posted";

/** Idea (no date) → Planned (has a date) → Posted. */
export function postState(p: Pick<Post, "status" | "scheduledFor">): PostState {
  if (p.status === "Posted") return "posted";
  return p.scheduledFor ? "planned" : "idea";
}

/** When a post shows on the calendar: postedAt once Posted, else scheduledFor. */
export function postMoment(p: Pick<Post, "status" | "postedAt" | "scheduledFor">): Date | null {
  return p.status === "Posted" ? (p.postedAt ?? p.scheduledFor) : (p.scheduledFor ?? p.postedAt);
}

/** The newest numbers snapshot for each post. */
export async function latestMetricsFor(postIds: number[]): Promise<Map<number, PostMetric>> {
  try {
    const map = new Map<number, PostMetric>();
    const ids = [...new Set(postIds)];
    if (!ids.length) return map;
    const db = await getDb();
    const rows = await db
      .selectDistinctOn([schema.postMetrics.postId])
      .from(schema.postMetrics)
      .where(inArray(schema.postMetrics.postId, ids))
      .orderBy(schema.postMetrics.postId, desc(schema.postMetrics.takenAt), desc(schema.postMetrics.id));
    for (const r of rows) map.set(r.postId, r);
    return map;
  } catch (error) {
    console.error("latestMetricsFor() database error:", error);
    return new Map();
  }
}

export type PostRow = { post: Post; account: SocialAccount | null; metric: PostMetric | null };

/** Planned and posted posts between two instants (the calendar grid), with their latest numbers. */
export async function calendarPosts(from: Date, to: Date): Promise<PostRow[]> {
  try {
    const db = await getDb();
    const rows = await db
      .select({ post: schema.posts, account: schema.socialAccounts })
      .from(schema.posts)
      .leftJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.posts.accountId))
      .where(
        or(
          and(gte(schema.posts.scheduledFor, from), lt(schema.posts.scheduledFor, to)),
          and(gte(schema.posts.postedAt, from), lt(schema.posts.postedAt, to)),
        ),
      )
      .orderBy(asc(schema.posts.id));
    const inRange = rows.filter((r) => {
      if (postState(r.post) === "idea") return false;
      const m = postMoment(r.post);
      return m !== null && m >= from && m < to;
    });
    const metrics = await latestMetricsFor(inRange.filter((r) => r.post.status === "Posted").map((r) => r.post.id));
    return inRange
      .map((r) => ({ ...r, metric: metrics.get(r.post.id) ?? null }))
      .sort((a, b) => (postMoment(a.post)?.getTime() ?? 0) - (postMoment(b.post)?.getTime() ?? 0) || a.post.id - b.post.id);
  } catch (error) {
    console.error("calendarPosts() database error:", error);
    return [];
  }
}

export type IdeaRow = { post: Post; account: SocialAccount | null };

/** The ideas notepad: posts that aren't posted and have no date yet, newest first. */
export async function listIdeas(limit = 300): Promise<IdeaRow[]> {
  try {
    const db = await getDb();
    return db
      .select({ post: schema.posts, account: schema.socialAccounts })
      .from(schema.posts)
      .leftJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.posts.accountId))
      .where(and(ne(schema.posts.status, "Posted"), isNull(schema.posts.scheduledFor)))
      .orderBy(desc(schema.posts.createdAt), desc(schema.posts.id))
      .limit(limit);
  } catch (error) {
    console.error("listIdeas() database error:", error);
    return [];
  }
}

export type TeamNames = { byId: Map<number, string>; byEmail: Map<string, string> };

/** Everyone's first name, by user id and by email, to say who planned a post or wrote an idea. */
export async function teamNames(): Promise<TeamNames> {
  try {
    const db = await getDb();
    const rows = await db.select({ id: schema.users.id, email: schema.users.email, name: schema.users.name }).from(schema.users);
    const byId = new Map<number, string>();
    const byEmail = new Map<string, string>();
    for (const u of rows) {
      const n = firstName(u.name, u.email);
      byId.set(u.id, n);
      byEmail.set(u.email.toLowerCase(), n);
    }
    return { byId, byEmail };
  } catch (error) {
    console.error("teamNames() database error:", error);
    return { byId: new Map(), byEmail: new Map() };
  }
}

/**
 * Who added a post or idea: the person it belongs to (ownerUserId), else
 * whoever created it (createdBy, an email), else "" (old or demo rows).
 */
export function addedBy(p: Pick<Post, "ownerUserId" | "createdBy">, names: TeamNames): { userId: number | null; name: string } {
  if (p.ownerUserId && names.byId.has(p.ownerUserId)) return { userId: p.ownerUserId, name: names.byId.get(p.ownerUserId) ?? "" };
  const email = p.createdBy.trim().toLowerCase();
  if (!email) return { userId: null, name: "" };
  return { userId: null, name: names.byEmail.get(email) ?? firstName("", email) };
}

/* ------------------------------------------------------------------ */
/* Inbound dashboard                                                   */
/* ------------------------------------------------------------------ */

type Published = { post: Post; account: SocialAccount; metric: PostMetric | null };

/**
 * Posts published since an IST date, with their latest numbers. `owners` null
 * = the whole team; `platform` null = every platform.
 */
async function publishedSince(fromYmd: string, owners: string[] | null, platform: string | null = null): Promise<Published[]> {
  try {
    const db = await getDb();
    const rows = await db
      .select({ post: schema.posts, account: schema.socialAccounts })
      .from(schema.posts)
      .innerJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.posts.accountId))
      .where(
        and(
          eq(schema.posts.status, "Posted"),
          gte(schema.posts.postedAt, istDayStart(fromYmd)),
          owners ? inArray(schema.socialAccounts.owner, owners) : undefined,
          platform ? eq(schema.socialAccounts.platform, platform) : undefined,
        ),
      )
      .orderBy(desc(schema.posts.postedAt));
    const metrics = await latestMetricsFor(rows.map((r) => r.post.id));
    return rows.map((r) => ({ ...r, metric: metrics.get(r.post.id) ?? null }));
  } catch (error) {
    console.error("publishedSince() database error:", error);
    return [];
  }
}

export type Totals = {
  posts: number;
  /** Posts that have numbers (at least impressions) */
  withNumbers: number;
  /** Sum of known impressions, null when no post has any */
  impressions: number | null;
  /** Engagement rate parts over posts with impressions: (reactions + comments + shares + saves) / impressions */
  engagement: { num: number; den: number };
  /** Likes, comments, shares and saves added up over every post that has any of them (null when none has) */
  engagements: number | null;
  /** Sum of known website clicks, null when no post has any */
  clicks: number | null;
};

const knownNum = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

function totals(rows: Published[]): Totals {
  let impressions: number | null = null;
  let clicks: number | null = null;
  let engagements: number | null = null;
  let withNumbers = 0;
  const engagement = { num: 0, den: 0 };
  for (const r of rows) {
    const v = r.metric?.impressions;
    if (knownNum(v)) {
      impressions = (impressions ?? 0) + v;
      withNumbers += 1;
    }
    const c = r.metric?.websiteClicks;
    if (knownNum(c)) clicks = (clicks ?? 0) + c;
    const m = r.metric;
    if (m && [m.reactions, m.comments, m.shares, m.saves].some(knownNum)) engagements = (engagements ?? 0) + engagementParts(m).num;
    const e = engagementParts(m);
    if (e.den > 0) {
      engagement.num += e.num;
      engagement.den += e.den;
    }
  }
  return { posts: rows.length, withNumbers, impressions, engagement, engagements, clicks };
}

export type PlatformLine = {
  platform: string;
  /** Last 30 days */
  posts: number;
  impressions: number | null;
  engagement: { num: number; den: number };
  engagements: number | null;
  clicks: number | null;
  /** Each account's latest follower count, added up */
  followers: number | null;
  /** This week and last week (posts by the week they went out) */
  week: { impressions: number | null; lastImpressions: number | null; newFollowers: number | null };
};

export type AccountLine = {
  accountId: number;
  owner: string;
  platform: string;
  label: string;
  /** Last 30 days */
  posts: number;
  impressions: number | null;
  engagement: { num: number; den: number };
  followers: number | null;
  newFollowers: number | null;
};

export type BestPost = {
  id: number;
  hook: string;
  platform: string;
  owner: string;
  postedAt: Date;
  impressions: number | null;
  engagements: number;
  engagement: { num: number; den: number };
};

export type InboundDashboard = {
  /** This week's Monday (IST) */
  weekStart: string;
  /** The one platform these numbers are for, or null for every platform */
  platform: string | null;
  thisWeek: Totals & { newFollowers: number | null };
  lastWeek: Totals & { newFollowers: number | null };
  /** Impressions of the posts published each week, oldest first */
  bars: { weeks: string[]; values: (number | null)[] };
  /** The same weeks as `bars`, split by platform (one series per platform in `platforms`) */
  trend: { platform: string; values: (number | null)[] }[];
  /** The same weeks as `bars`: followers on every account in view, each account's latest count by that week, added up */
  followersByWeek: (number | null)[];
  /**
   * Last 30 days, per platform: every platform these owners have an account
   * on or posted from (the three main ones when there are none), or just the
   * chosen platform.
   */
  platforms: PlatformLine[];
  /** Last 30 days, per account in view, most impressions first */
  accounts: AccountLine[];
  /** Followers now: each account's latest count, added up (null without any) */
  followers: number | null;
  /** Top 5 by engagements in the last 30 days */
  best: BestPost[];
  /** When numbers (post or account) were last added, by anyone */
  lastNumbersAt: Date | null;
};

/** Platforms in a stable order: LinkedIn, Instagram, X, then any others A to Z. */
export function sortPlatforms(list: Iterable<string>): string[] {
  const set = new Set([...list].filter(Boolean));
  const main = (PLATFORMS as readonly string[]).filter((p) => set.has(p));
  return [...main, ...[...set].filter((p) => !main.includes(p)).sort()];
}

/**
 * Everything the Inbound dashboard shows, for some owners (null = the whole
 * team) and one platform (`opts.platform`; null = every platform). New
 * followers come from weekly account snapshots: followers this week minus the
 * same account's followers the week before.
 */
export async function inboundDashboard(
  owners: string[] | null,
  today: string = todayIST(),
  weeks = 10,
  opts: { platform?: string | null } = {},
): Promise<InboundDashboard> {
  // Initialize fallback values used in catch block
  const platform = opts.platform ?? null;
  const weekList = Array.from({ length: weeks }, (_, i) => addDays(todayIST(), -7 * (weeks - 1 - i)));
  const platformList = platform ? [platform] : [...PLATFORMS];

  try {
    const db = await getDb();
    const ws = weekStart(today);
    const prevWs = addDays(ws, -7);
    const since30 = addDays(today, -29);
    const from = weekList[0] < since30 ? weekList[0] : since30;
    const A = schema.socialAccounts;

  const [rows, accounts, snaps, [lastPost], [lastAccount]] = await Promise.all([
    publishedSince(from, owners, platform),
    db
      .select()
      .from(A)
      .where(and(owners ? inArray(A.owner, owners) : undefined, platform ? eq(A.platform, platform) : undefined))
      .orderBy(asc(A.sortOrder), asc(A.id)),
    db
      .select({ snapshot: schema.accountSnapshots })
      .from(schema.accountSnapshots)
      .innerJoin(A, eq(A.id, schema.accountSnapshots.accountId))
      .where(and(owners ? inArray(A.owner, owners) : undefined, platform ? eq(A.platform, platform) : undefined))
      .orderBy(desc(schema.accountSnapshots.weekStarting), desc(schema.accountSnapshots.id)),
    db.select({ at: sql<Date | null>`max(${schema.postMetrics.createdAt})` }).from(schema.postMetrics),
    db.select({ at: sql<Date | null>`max(${schema.accountSnapshots.createdAt})` }).from(schema.accountSnapshots),
  ]);

  const weekOf = (r: Published) => (r.post.postedAt ? weekStart(toYmd(r.post.postedAt)) : "");
  const recent = rows.filter((r) => r.post.postedAt && toYmd(r.post.postedAt) >= since30);

  // Followers per account, newest week first (the newest row of a week wins).
  const history = new Map<number, { week: string; followers: number }[]>();
  for (const { snapshot: s } of snaps) {
    if (typeof s.followers !== "number") continue;
    const list = history.get(s.accountId) ?? [];
    if (!list.some((h) => h.week === s.weekStarting)) list.push({ week: s.weekStarting, followers: s.followers });
    history.set(s.accountId, list);
  }
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const followersIn = (week: string, id: number) => history.get(id)?.find((h) => h.week === week)?.followers;
  const latestOf = (id: number) => history.get(id)?.[0]?.followers ?? null;
  const sumOver = (ids: number[], f: (id: number) => number | null | undefined): number | null => {
    let total: number | null = null;
    for (const id of ids) {
      const v = f(id);
      if (typeof v === "number") total = (total ?? 0) + v;
    }
    return total;
  };
  const gained = (ids: number[], week: string) =>
    sumOver(ids, (id) => {
      const now = followersIn(week, id);
      const before = followersIn(addDays(week, -7), id);
      return now !== undefined && before !== undefined ? now - before : null;
    });
  const idsOn = (p: string | null) => accounts.filter((a) => !p || a.platform === p).map((a) => a.id);
  const allIds = idsOn(null);

  const impressionsIn = (list: Published[], week: string): number | null => {
    let v: number | null = null;
    for (const r of list) {
      if (weekOf(r) !== week) continue;
      const imp = r.metric?.impressions;
      if (knownNum(imp)) v = (v ?? 0) + imp;
    }
    return v;
  };

  const platformList = platform
    ? [platform]
    : (() => {
        const seen = sortPlatforms([...accounts.map((a) => a.platform), ...rows.map((r) => r.account.platform)]);
        return seen.length ? seen : [...PLATFORMS];
      })();

  const platforms: PlatformLine[] = platformList.map((p) => {
    const mine = rows.filter((r) => r.account.platform === p);
    const t = totals(recent.filter((r) => r.account.platform === p));
    const ids = idsOn(p);
    return {
      platform: p,
      posts: t.posts,
      impressions: t.impressions,
      engagement: t.engagement,
      engagements: t.engagements,
      clicks: t.clicks,
      followers: sumOver(ids, latestOf),
      week: { impressions: impressionsIn(mine, ws), lastImpressions: impressionsIn(mine, prevWs), newFollowers: gained(ids, ws) },
    };
  });

  const accountLines: AccountLine[] = accounts
    .map((a) => {
      const t = totals(recent.filter((r) => r.account.id === a.id));
      return {
        accountId: a.id,
        owner: a.owner,
        platform: a.platform,
        label: a.label || `${ownerLabel(a.owner)} on ${PLATFORM_SHORT[a.platform] ?? a.platform}`,
        posts: t.posts,
        impressions: t.impressions,
        engagement: t.engagement,
        followers: latestOf(a.id),
        newFollowers: gained([a.id], ws),
      };
    })
    // Leave out accounts that are switched off and have nothing to show.
    .filter((l) => accountById.get(l.accountId)?.active || l.posts > 0 || l.followers !== null)
    .sort((a, b) => (b.impressions ?? -1) - (a.impressions ?? -1) || (b.followers ?? -1) - (a.followers ?? -1) || a.accountId - b.accountId);

  // Each account's latest follower count by the end of each week, added up.
  const followersByWeek = weekList.map((w) => sumOver(allIds, (id) => history.get(id)?.find((h) => h.week <= w)?.followers));

  const best: BestPost[] = recent
    .filter((r) => r.metric && r.post.postedAt)
    .map((r) => {
      const e = engagementParts(r.metric);
      return {
        id: r.post.id,
        hook: r.post.hook,
        platform: r.account.platform,
        owner: r.account.owner,
        postedAt: r.post.postedAt as Date,
        impressions: r.metric?.impressions ?? null,
        engagements: e.num,
        engagement: e,
      };
    })
    .filter((b) => b.engagements > 0 || (b.impressions ?? 0) > 0)
    .sort((a, b) => b.engagements - a.engagements || (b.impressions ?? 0) - (a.impressions ?? 0))
    .slice(0, 5);

  const times = [lastPost?.at, lastAccount?.at].filter(Boolean).map((d) => new Date(d as Date | string));
  const lastNumbersAt = times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null;

  return {
      weekStart: ws,
      platform,
      thisWeek: { ...totals(rows.filter((r) => weekOf(r) === ws)), newFollowers: gained(allIds, ws) },
      lastWeek: { ...totals(rows.filter((r) => weekOf(r) === prevWs)), newFollowers: gained(allIds, prevWs) },
      bars: { weeks: weekList, values: weekList.map((w) => impressionsIn(rows, w)) },
      trend: platformList.map((p) => {
        const mine = rows.filter((r) => r.account.platform === p);
        return { platform: p, values: weekList.map((w) => impressionsIn(mine, w)) };
      }),
      followersByWeek,
      platforms,
      accounts: accountLines,
      followers: sumOver(allIds, latestOf),
      best,
      lastNumbersAt,
    };
  } catch (error) {
    console.error("inboundDashboard() database error:", error);
    return {
      weekStart: weekStart(today),
      platform,
      thisWeek: { posts: 0, withNumbers: 0, impressions: null, engagement: { num: 0, den: 0 }, engagements: null, clicks: null, newFollowers: null },
      lastWeek: { posts: 0, withNumbers: 0, impressions: null, engagement: { num: 0, den: 0 }, engagements: null, clicks: null, newFollowers: null },
      bars: { weeks: weekList, values: weekList.map(() => null) },
      trend: platformList.map((p) => ({ platform: p, values: weekList.map(() => null) })),
      followersByWeek: weekList.map(() => null),
      platforms: [],
      accounts: [],
      followers: null,
      best: [],
      lastNumbersAt: null,
    };
  }
}
