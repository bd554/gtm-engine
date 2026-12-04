/** Data loading for the Leads page (server only). First-side (client) leads only. */
import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Lead } from "@/db/schema";
import { todayIST } from "@/lib/dates";
import { clampInt } from "@/lib/format";
import { CLIENT_STATUSES, GROW_TRACK, OUT_OF_FUNNEL, SIDE_LABEL } from "@/lib/vocab";
import { noFollowUpStatuses, one } from "./side";

export const PAGE_SIZE = 50;
export const BOARD_LIMIT = 500;

/**
 * Which leads to show: the one "Show" dropdown. It also holds the
 * statuses, so there's no separate status filter and no "show parked and lost" link.
 *   open     = not archived, not Parked or Lost (the default: leads still in play)
 *   due      = open follow-ups due today or earlier
 *   closed   = Parked and Lost
 *   archived = archived only
 *   all      = everything
 * A status in the dropdown (e.g. "Contacted") shows that status, not archived.
 */
export type ShowKey = "open" | "due" | "closed" | "archived" | "all";
const SHOW_KEYS: readonly ShowKey[] = ["open", "due", "closed", "archived", "all"];

export type LeadFilters = {
  /** "leads" = the Leads tab, "grow" = Accounts to grow (?tab=grow). */
  track: "leads" | "grow";
  view: "list" | "board";
  q: string;
  /** One status ("" = none); picked from the Show dropdown. */
  status: string;
  /** "" = anyone's, "me", "none" (nobody yet) or a teammate's user id. */
  owner: string;
  source: string;
  minScore: number | null;
  show: ShowKey;
  sort: "new" | "score";
  /** Scoring tier ("" = all): Hot, Warm, Grow, Park. */
  tier: string;
  /** Where we can reach them ("" = any): email, linkedin, reddit, x, other. */
  channel: string;
  /** "day" splits the list into one group per day it was added. */
  group: "none" | "day";
  page: number;
};

export const TIER_FILTERS = ["Hot", "Warm", "Grow", "Park"] as const;
export const CHANNEL_FILTERS = [
  { value: "email", label: "Email" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "reddit", label: "Reddit" },
  { value: "x", label: "X" },
  { value: "other", label: "Other" },
] as const;

type SP = Record<string, string | string[] | undefined>;

const STATUSES: readonly string[] = CLIENT_STATUSES;

export function parseFilters(sp: SP): LeadFilters {
  const showRaw = one(sp.show);
  // Old links still work: ?status=X, ?due=1, ?archived=1, ?closed=1, ?show=active.
  const statusRaw = STATUSES.includes(showRaw) ? showRaw : one(sp.status);
  const status = STATUSES.includes(statusRaw) ? statusRaw : "";
  const minRaw = one(sp.minScore);
  const ownerRaw = one(sp.owner);
  const show: ShowKey =
    SHOW_KEYS.find((k) => k === showRaw) ??
    (one(sp.due) === "1" ? "due" : one(sp.archived) === "1" ? "all" : one(sp.closed) === "1" ? "closed" : "open");
  return {
    track: one(sp.tab) === "grow" ? "grow" : "leads",
    view: one(sp.view) === "board" ? "board" : "list",
    q: one(sp.q).slice(0, 100),
    status,
    owner: ownerRaw === "me" || ownerRaw === "none" || /^\d{1,9}$/.test(ownerRaw) ? ownerRaw : "",
    source: one(sp.source).slice(0, 100),
    minScore: minRaw ? clampInt(minRaw, 0, 6, 0) : null,
    show: status ? "open" : show,
    sort: one(sp.sort) === "score" ? "score" : "new",
    tier: (TIER_FILTERS as readonly string[]).includes(one(sp.tier)) ? one(sp.tier) : "",
    channel: CHANNEL_FILTERS.some((c) => c.value === one(sp.channel)) ? one(sp.channel) : "",
    group: one(sp.group) === "day" ? "day" : "none",
    page: clampInt(one(sp.page) || "1", 1, 100_000, 1),
  };
}

/** The Show dropdown's value: the status if one is picked, else the view key ("" = open). */
export function showValue(f: LeadFilters): string {
  return f.status || (f.show === "open" ? "" : f.show);
}

/** Is any filter (other than view, sort and page) set? */
export function hasFilters(f: LeadFilters): boolean {
  return Boolean(f.q || f.status || f.owner || f.source || f.tier || f.channel || f.minScore !== null || f.show !== "open");
}

/** Query string for these filters, with overrides ("" or null drops a key). */
export function filterQuery(
  f: LeadFilters,
  over: Partial<Record<"view" | "q" | "show" | "owner" | "source" | "minScore" | "sort" | "tier" | "channel" | "group" | "page", string | number | null>> = {},
): string {
  const base: Record<string, string> = {
    tab: f.track === "grow" ? "grow" : "",
    view: f.view === "board" ? "board" : "",
    q: f.q,
    show: showValue(f),
    owner: f.owner,
    source: f.source,
    minScore: f.minScore === null ? "" : String(f.minScore),
    sort: f.sort === "score" ? "score" : "",
    tier: f.tier,
    channel: f.channel,
    group: f.group === "day" ? "day" : "",
    page: f.page > 1 ? String(f.page) : "",
  };
  for (const [k, v] of Object.entries(over)) base[k] = v === null || v === undefined ? "" : String(v);
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(base)) if (v) params.set(k, v);
  const s = params.toString();
  return s ? `?${s}` : "";
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const L = schema.leads;
const isClient = eq(L.side, "client");
const isGrow = eq(L.track, GROW_TRACK);
const notGrow = ne(L.track, GROW_TRACK);

function dueCond(today: string): SQL | undefined {
  return and(lte(L.nextDate, today), notInArray(L.status, noFollowUpStatuses("client")));
}

function whereFor(f: LeadFilters, today: string, meId: number | null): SQL | undefined {
  const conds: (SQL | undefined)[] = [isClient, f.track === "grow" ? isGrow : notGrow];
  if (f.owner === "me") conds.push(meId ? eq(L.ownerUserId, meId) : sql`false`);
  else if (f.owner === "none") conds.push(isNull(L.ownerUserId));
  else if (f.owner) conds.push(eq(L.ownerUserId, Number(f.owner)));
  if (f.status) {
    conds.push(eq(L.archived, false), eq(L.status, f.status));
  } else if (f.show === "open") {
    conds.push(eq(L.archived, false), notInArray(L.status, [...OUT_OF_FUNNEL]));
  } else if (f.show === "due") {
    conds.push(eq(L.archived, false), dueCond(today));
  } else if (f.show === "closed") {
    conds.push(eq(L.archived, false), inArray(L.status, [...OUT_OF_FUNNEL]));
  } else if (f.show === "archived") {
    conds.push(eq(L.archived, true));
  }
  if (f.q) {
    const like = `%${escapeLike(f.q)}%`;
    conds.push(or(ilike(L.label, like), ilike(L.name, like), ilike(L.company, like), ilike(L.email, like), ilike(L.city, like), ilike(L.website, like), ilike(L.domain, like)));
  }
  if (f.source) conds.push(eq(L.source, f.source));
  if (f.tier) conds.push(eq(L.tier, f.tier));
  if (f.channel) conds.push(channelCond(f.channel));
  if (f.minScore !== null) conds.push(gte(L.score, f.minScore));
  return and(...conds);
}

const LINKEDIN = sql`(${L.signalLink} ilike '%linkedin.com%' or ${L.profileLink} ilike '%linkedin.com%' or ${L.channel} ilike '%linkedin%')`;
const REDDIT = sql`(${L.signalLink} ilike '%reddit.com%' or ${L.profileLink} ilike '%reddit.com%')`;
const XCOM = sql`(${L.signalLink} ~* '(^|//|\.)(x|twitter)\.com' or ${L.profileLink} ~* '(^|//|\.)(x|twitter)\.com')`;
const HAS_EMAIL = sql`(${L.email} <> '' and ${L.emailStatus} <> 'Invalid')`;

/** Leads we can reach on a channel (matches reachChannels in side.ts). */
function channelCond(channel: string): SQL {
  if (channel === "email") return HAS_EMAIL;
  if (channel === "linkedin") return LINKEDIN;
  if (channel === "reddit") return REDDIT;
  if (channel === "x") return XCOM;
  return sql`not (${HAS_EMAIL} or ${LINKEDIN} or ${REDDIT} or ${XCOM})`;
}

async function count(where: SQL | undefined): Promise<number> {
  try {
    const db = await getDb();
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(L).where(where);
    return n;
  } catch (error) {
    console.error("count() database error:", error);
    return 0;
  }
}

/** The Rejected tab's count: posts rejected and leads parked in the last 7 days. */
async function countRejectedWeek(): Promise<number> {
  try {
    const db = await getDb();
    const [[{ n }], [{ p }]] = await Promise.all([
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.signals)
        .where(and(eq(schema.signals.status, "rejected"), sql`coalesce(${schema.signals.processedAt}, ${schema.signals.createdAt}) >= now() - interval '7 days'`)),
      db
        .select({ p: sql<number>`count(*)::int` })
        .from(L)
        .where(and(isClient, eq(L.status, "Parked"), eq(L.archived, false), ne(L.track, GROW_TRACK), sql`${L.createdAt} >= now() - interval '7 days'`)),
    ]);
    return n + p;
  } catch (error) {
    console.error("countRejectedWeek() database error:", error);
    return 0;
  }
}

async function countPostsWaiting(): Promise<number> {
  try {
    const db = await getDb();
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.signals)
      .where(inArray(schema.signals.status, ["new", "error"]));
    return n;
  } catch (error) {
    console.error("countPostsWaiting() database error:", error);
    return 0;
  }
}

/** Numbers for the tab and the Show dropdown. */
export async function loadLeadCounts(track: "leads" | "grow" = "leads"): Promise<{ active: number; grow: number; due: number; postsWaiting: number; rejectedWeek: number }> {
  const today = todayIST();
  const open = and(isClient, eq(L.archived, false), notInArray(L.status, [...OUT_OF_FUNNEL]));
  const [active, grow, due, postsWaiting, rejectedWeek] = await Promise.all([
    count(and(open, notGrow)),
    count(and(open, isGrow)),
    count(and(isClient, eq(L.archived, false), dueCond(today), track === "grow" ? isGrow : notGrow)),
    countPostsWaiting(),
    countRejectedWeek(),
  ]);
  return { active, grow, due, postsWaiting, rejectedWeek };
}

export async function loadLeadList(f: LeadFilters, meId: number | null = null): Promise<{ rows: Lead[]; total: number; page: number; pages: number; today: string }> {
  const today = todayIST();
  // Best first: the 0-6 score (tier order), then Fit + Intent points inside it.
  const order = f.sort === "score" ? [desc(L.score), desc(sql`${L.fitPoints} + ${L.intentPoints}`), desc(L.createdAt), desc(L.id)] : [desc(L.createdAt), desc(L.id)];

  try {
    const db = await getDb();
    if (f.view === "board") {
      const where = whereFor(f, today, meId);
      const [rows, total] = await Promise.all([db.select().from(L).where(where).orderBy(...order).limit(BOARD_LIMIT), count(where)]);
      return { rows, total, page: 1, pages: 1, today };
    }
    const where = whereFor(f, today, meId);
    const total = await count(where);
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(f.page, pages);
    const rows = await db
      .select()
      .from(L)
      .where(where)
      .orderBy(...order)
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    return { rows, total, page, pages, today };
  } catch (error) {
    console.error("loadLeadList() database error:", error);
    return { rows: [], total: 0, page: 1, pages: 1, today };
  }
}

/** Sources that appear on client leads (for the filter). */
export async function loadLeadSources(): Promise<string[]> {
  try {
    const db = await getDb();
    const rows = await db
      .selectDistinct({ source: L.source })
      .from(L)
      .where(and(isClient, ne(L.source, "")))
      .orderBy(asc(L.source));
    return rows.map((r) => r.source);
  } catch (error) {
    console.error("loadLeadSources() database error:", error);
    return [];
  }
}

/** Channel names for the Source dropdown in Edit details: client channels first, then the rest. */
export async function loadSourceOptions(): Promise<string[]> {
  try {
    const db = await getDb();
    const rows = await db
      .select({ name: schema.channels.name, side: schema.channels.side })
      .from(schema.channels)
      .orderBy(asc(schema.channels.sortOrder), asc(schema.channels.name));
    const mine = (s: string) => s === "Both" || s === SIDE_LABEL.client;
    return [...rows.filter((r) => mine(r.side)), ...rows.filter((r) => !mine(r.side))].map((r) => r.name);
  } catch (error) {
    console.error("loadSourceOptions() database error:", error);
    return [];
  }
}
