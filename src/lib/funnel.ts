/**
 * Funnel and channel metrics (the Outbound dashboard at /outbound, and /channels).
 *
 * "Reached a stage" means a lead got at least that far at some point, not only
 * where it sits now: its current status, any status in its timeline, a
 * contacted date (reached Contacted) or a won date (reached the won stage). So
 * a lead that went Replied → Lost still counts as replied.
 *
 * Archived leads are left out everywhere.
 */
import "server-only";
import { and, eq, gte, inArray, isNotNull, notLike, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { addDays, daysBetween, istDayStart, todayIST, toYmd, weekStart } from "./dates";
import { CLIENT_WON, FREELANCER_WON, funnelFor, statusesFor, type Side } from "./vocab";

/* ------------------------------------------------------------------ */
/* Ranges                                                              */
/* ------------------------------------------------------------------ */

export const RANGES = [
  { key: "week", label: "This week" },
  { key: "4weeks", label: "Last 4 weeks" },
  { key: "month", label: "This month" },
  { key: "all", label: "All time" },
] as const;
export type RangeKey = (typeof RANGES)[number]["key"];

export function parseRange(v: unknown): RangeKey {
  return RANGES.some((r) => r.key === v) ? (v as RangeKey) : "4weeks";
}

/** The Outbound dashboard's period switcher. */
export const PERIODS = [
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "all", label: "All time" },
] as const satisfies readonly { key: RangeKey; label: string }[];
export type PeriodKey = (typeof PERIODS)[number]["key"];

export function parsePeriod(v: unknown): PeriodKey {
  return PERIODS.some((p) => p.key === v) ? (v as PeriodKey) : "week";
}

/** First IST date of a range ("YYYY-MM-DD"), or null for all time. Weeks start Monday. */
export function rangeStart(range: RangeKey, today: string = todayIST()): string | null {
  if (range === "week") return weekStart(today);
  if (range === "4weeks") return addDays(weekStart(today), -21);
  if (range === "month") return `${today.slice(0, 8)}01`;
  return null;
}

export function parseSide(v: unknown): Side {
  return v === "freelancer" ? "freelancer" : "client";
}

export function wonStatus(side: Side): string {
  return side === "client" ? CLIENT_WON : FREELANCER_WON;
}

/** Outbox statuses that mean the email actually went out. */
export const SENT_STATUSES = ["Sent", "Replied", "Bounced", "Opted out"] as const;

/* ------------------------------------------------------------------ */
/* Lead facts                                                          */
/* ------------------------------------------------------------------ */

export type LeadFact = {
  id: number;
  side: Side;
  status: string;
  source: string;
  domain: string;
  createdYmd: string;
  wonOn: string | null;
  /** Highest funnel stage index this lead ever reached (0 = the first stage). */
  reached: number;
};

/** Every non-archived lead (optionally one side, optionally created since an IST date) with the furthest stage it reached. */
export async function leadFacts(opts: { side?: Side; since?: string | null } = {}): Promise<LeadFact[]> {
  try {
    const db = await getDb();
    const conds = [eq(schema.leads.archived, false)];
    if (opts.side) conds.push(eq(schema.leads.side, opts.side));
    if (opts.since) conds.push(gte(schema.leads.createdAt, istDayStart(opts.since)));
    const where = and(...conds);

    const [rows, events] = await Promise.all([
      db
        .select({
          id: schema.leads.id,
          side: schema.leads.side,
          status: schema.leads.status,
          source: schema.leads.source,
          domain: schema.leads.domain,
          createdAt: schema.leads.createdAt,
          contactedOn: schema.leads.contactedOn,
          wonOn: schema.leads.wonOn,
        })
        .from(schema.leads)
        .where(where),
      db
        .selectDistinct({ leadId: schema.leadEvents.leadId, toStatus: schema.leadEvents.toStatus })
        .from(schema.leadEvents)
        .innerJoin(schema.leads, eq(schema.leads.id, schema.leadEvents.leadId))
        .where(and(where, isNotNull(schema.leadEvents.toStatus))),
    ]);

    const history = new Map<number, string[]>();
    for (const e of events) {
      if (!e.toStatus) continue;
      const list = history.get(e.leadId) ?? [];
      list.push(e.toStatus);
      history.set(e.leadId, list);
    }

    return rows.map((r) => {
      const side: Side = r.side === "freelancer" ? "freelancer" : "client";
      const funnel = funnelFor(side);
      let reached = Math.max(0, funnel.indexOf(r.status));
      for (const s of history.get(r.id) ?? []) reached = Math.max(reached, funnel.indexOf(s));
      if (r.contactedOn) reached = Math.max(reached, funnel.indexOf("Contacted"));
      if (r.wonOn) reached = Math.max(reached, funnel.indexOf(wonStatus(side)));
      return {
        id: r.id,
        side,
        status: r.status,
        source: r.source.trim(),
        domain: r.domain.trim(),
        createdYmd: toYmd(r.createdAt),
        wonOn: r.wonOn,
        reached,
      };
    });
  } catch (error) {
    console.error("leadFacts() database error:", error);
    return [];
  }
}

function idx(side: Side, status: string): number {
  return funnelFor(side).indexOf(status);
}
export function isContacted(f: LeadFact): boolean {
  return f.reached >= idx(f.side, "Contacted");
}
export function isReplied(f: LeadFact): boolean {
  return f.reached >= idx(f.side, "Replied");
}
export function isWonFact(f: LeadFact): boolean {
  return f.reached >= idx(f.side, wonStatus(f.side));
}

/* ------------------------------------------------------------------ */
/* Funnel                                                              */
/* ------------------------------------------------------------------ */

export type FunnelReport = {
  stages: { status: string; count: number }[];
  parked: number;
  lost: number;
  total: number;
};

export function funnelFromFacts(side: Side, facts: LeadFact[]): FunnelReport {
  const funnel = funnelFor(side);
  return {
    stages: funnel.map((status, i) => ({ status, count: facts.filter((f) => f.reached >= i).length })),
    parked: facts.filter((f) => f.status === "Parked").length,
    lost: facts.filter((f) => f.status === "Lost").length,
    total: facts.length,
  };
}

/** Leads per status right now (non-archived), in funnel order. */
export async function currentPipeline(side: Side): Promise<{ status: string; count: number }[]> {
  try {
    const db = await getDb();
    const rows = await db
      .select({ status: schema.leads.status, n: sql<number>`count(*)::int` })
      .from(schema.leads)
      .where(and(eq(schema.leads.side, side), eq(schema.leads.archived, false)))
      .groupBy(schema.leads.status);
    const map = new Map(rows.map((r) => [r.status, r.n]));
    const known = statusesFor(side).map((status) => ({ status, count: map.get(status) ?? 0 }));
    const other = rows.filter((r) => !statusesFor(side).includes(r.status)).map((r) => ({ status: r.status, count: r.n }));
    return [...known, ...other];
  } catch (error) {
    console.error("currentPipeline() database error:", error);
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* This week                                                           */
/* ------------------------------------------------------------------ */

export type WeekActivity = {
  since: string;
  emailsSent: number;
  loggedReachedOut: number;
  replyEvents: number;
  loggedReplies: number;
  callEvents: number;
  loggedCalls: number;
  newLeads: number;
  won: number;
};

export async function weekActivity(side: Side): Promise<WeekActivity> {
  try {
    const db = await getDb();
    const since = weekStart();
    const start = istDayStart(since);
    const callStatuses = ["Call booked", "Call done"];

    const eventCount = (statuses: string[]) =>
      db
        .select({ n: sql<number>`count(distinct ${schema.leadEvents.leadId})::int` })
        .from(schema.leadEvents)
        .innerJoin(schema.leads, eq(schema.leads.id, schema.leadEvents.leadId))
        .where(
          and(
            eq(schema.leads.side, side),
            eq(schema.leads.archived, false),
            inArray(schema.leadEvents.toStatus, statuses),
            gte(schema.leadEvents.createdAt, start),
          ),
        );

    const [[sent], [log], [replies], [calls], [fresh], [won]] = await Promise.all([
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.outbox)
        .where(and(eq(schema.outbox.side, side), inArray(schema.outbox.status, [...SENT_STATUSES]), gte(schema.outbox.sentAt, start))),
      db
        .select({
          reachedOut: sql<number>`coalesce(sum(${schema.activityLog.reachedOut}), 0)::int`,
          replies: sql<number>`coalesce(sum(${schema.activityLog.replies}), 0)::int`,
          calls: sql<number>`coalesce(sum(${schema.activityLog.callsBooked}), 0)::int`,
        })
        .from(schema.activityLog)
        .where(and(eq(schema.activityLog.side, side), gte(schema.activityLog.date, since))),
      eventCount(["Replied"]),
      eventCount(callStatuses),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.leads)
        .where(and(eq(schema.leads.side, side), eq(schema.leads.archived, false), gte(schema.leads.createdAt, start))),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.leads)
        .where(and(eq(schema.leads.side, side), eq(schema.leads.archived, false), gte(schema.leads.wonOn, since))),
    ]);

    return {
      since,
      emailsSent: sent.n,
      loggedReachedOut: log.reachedOut,
      replyEvents: replies.n,
      loggedReplies: log.replies,
      callEvents: calls.n,
      loggedCalls: log.calls,
      newLeads: fresh.n,
      won: won.n,
    };
  } catch (error) {
    console.error("weekActivity() database error:", error);
    return {
      since: weekStart(),
      emailsSent: 0,
      loggedReachedOut: 0,
      replyEvents: 0,
      loggedReplies: 0,
      callEvents: 0,
      loggedCalls: 0,
      newLeads: 0,
      won: 0,
    };
  }
}

/* ------------------------------------------------------------------ */
/* All time and breakdowns                                             */
/* ------------------------------------------------------------------ */

export type AllTime = { leads: number; contacted: number; won: number; avgDaysToWin: number | null; wonWithDates: number };

export function allTimeFromFacts(facts: LeadFact[]): AllTime {
  const withDates = facts.filter((f) => f.wonOn);
  const days = withDates.map((f) => Math.max(0, daysBetween(f.createdYmd, f.wonOn as string)));
  return {
    leads: facts.length,
    contacted: facts.filter(isContacted).length,
    won: facts.filter(isWonFact).length,
    avgDaysToWin: days.length ? days.reduce((a, b) => a + b, 0) / days.length : null,
    wonWithDates: days.length,
  };
}

export type BreakdownRow = { key: string; leads: number; contacted: number; replied: number; won: number };

/** Leads, contacted+, replied+ and won, grouped by domain or source. Empty values group as "". */
export function breakdown(facts: LeadFact[], by: "domain" | "source"): BreakdownRow[] {
  const map = new Map<string, BreakdownRow>();
  for (const f of facts) {
    const key = f[by];
    const row = map.get(key.toLowerCase()) ?? { key, leads: 0, contacted: 0, replied: 0, won: 0 };
    row.leads += 1;
    if (isContacted(f)) row.contacted += 1;
    if (isReplied(f)) row.replied += 1;
    if (isWonFact(f)) row.won += 1;
    map.set(key.toLowerCase(), row);
  }
  return [...map.values()];
}

/** Leads added per IST day for the last `days` days (oldest first, today last). */
export async function leadsPerDay(side: Side, days = 30): Promise<{ date: string; count: number }[]> {
  const db = await getDb();
  const today = todayIST();
  const first = addDays(today, -(days - 1));
  const rows = await db
    .select({ createdAt: schema.leads.createdAt })
    .from(schema.leads)
    .where(and(eq(schema.leads.side, side), eq(schema.leads.archived, false), gte(schema.leads.createdAt, istDayStart(first))));
  const counts = new Map<string, number>();
  for (const r of rows) {
    const d = toYmd(r.createdAt);
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(first, i);
    return { date, count: counts.get(date) ?? 0 };
  });
}

/** Posts the listeners found since an IST date (null = all time), and how many of them became leads. */
export async function postsChecked(since: string | null): Promise<{ checked: number; leads: number }> {
  try {
    const db = await getDb();
    const [row] = await db
      .select({
        checked: sql<number>`count(*)::int`,
        leads: sql<number>`count(*) filter (where ${schema.signals.status} = 'lead')::int`,
      })
      .from(schema.signals)
      .where(since ? gte(schema.signals.createdAt, istDayStart(since)) : undefined);
    return { checked: row?.checked ?? 0, leads: row?.leads ?? 0 };
  } catch (error) {
    console.error("postsChecked() database error:", error);
    return { checked: 0, leads: 0 };
  }
}

/** One teammate's reach-outs in a period: emails they pressed Send on, and leads they marked reached by hand. */
export type PersonReach = { actor: string; emails: number; byHand: number };

/**
 * Client reach-outs per person since an IST date (null = all time), for the
 * Outbound dashboard's "Who reached out". Emails count by who pressed Send
 * (follow-ups too); by hand counts leads someone moved to Contacted (a DM
 * marked Done, or a status change), leaving out the moves made by an email send.
 */
export async function reachOutsByPerson(since: string | null): Promise<PersonReach[]> {
  try {
    const db = await getDb();
    const start = since ? istDayStart(since) : null;
    const O = schema.outbox;
    const E = schema.leadEvents;
    const [emails, marks] = await Promise.all([
      db
        .select({ actor: O.approvedBy, n: sql<number>`count(*)::int` })
        .from(O)
        .where(and(eq(O.side, "client"), inArray(O.status, [...SENT_STATUSES]), isNotNull(O.approvedBy), start ? gte(O.sentAt, start) : undefined))
        .groupBy(O.approvedBy),
      db
        .select({ actor: E.actor, n: sql<number>`count(distinct ${E.leadId})::int` })
        .from(E)
        .innerJoin(schema.leads, eq(schema.leads.id, E.leadId))
        .where(and(eq(schema.leads.side, "client"), eq(E.toStatus, "Contacted"), notLike(E.body, "%sent by email."), start ? gte(E.createdAt, start) : undefined))
        .groupBy(E.actor),
    ]);
    const map = new Map<string, PersonReach>();
    const row = (actor: string) => {
      const key = actor.trim().toLowerCase();
      const r = map.get(key) ?? { actor: key, emails: 0, byHand: 0 };
      map.set(key, r);
      return r;
    };
    for (const e of emails) if (e.actor?.includes("@")) row(e.actor).emails += e.n;
    for (const m of marks) if (m.actor.includes("@")) row(m.actor).byHand += m.n;
    return [...map.values()];
  } catch (error) {
    console.error("reachOutsByPerson() database error:", error);
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Channels                                                            */
/* ------------------------------------------------------------------ */

export type ChannelStat = { source: string; leadsThisWeek: number; leads: number; contacted: number; won: number };

/** Lead stats per source (lower-cased key), for matching against channel names. */
export async function channelStats(): Promise<Map<string, ChannelStat>> {
  const facts = await leadFacts();
  const ws = weekStart();
  const map = new Map<string, ChannelStat>();
  for (const f of facts) {
    const key = f.source.toLowerCase();
    const row = map.get(key) ?? { source: f.source, leadsThisWeek: 0, leads: 0, contacted: 0, won: 0 };
    row.leads += 1;
    if (f.createdYmd >= ws) row.leadsThisWeek += 1;
    if (isContacted(f)) row.contacted += 1;
    if (isWonFact(f)) row.won += 1;
    map.set(key, row);
  }
  return map;
}
