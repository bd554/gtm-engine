/**
 * The Tool calendar (/outbound/calendar): every day, how many leads each
 * outbound tool brings, where they convert, how many runs each tool did and
 * how the briefings ran.
 *
 * For each IST day and each outbound tool:
 * - runs: how many times the tool ran that day (see `runsFor` below);
 * - posts: public posts it found (listener tools: SnitchFeed, F5Bot, AyeWatch,
 *   Google Alerts), and how many of them became leads;
 * - leads: client leads added that day with this tool as their source, and how
 *   far those leads have got since (reached out, replied, call, won). So a
 *   past day's conversion keeps growing as its leads move on;
 * - credits: credits the tool used that day (tool_usage);
 * - emails: work emails an email finder found that day.
 *
 * Plus how the day's runs went: the morning founder brief, the daily lead run, the
 * hourly post check, alerts sent in, Claude's post checks, emails sent and DMs.
 *
 * Client-side leads only; archived leads left out.
 * Leads whose source is an Inbound channel are left out; an unknown source
 * still gets its own row, so nothing goes missing.
 */
import "server-only";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { addDays, istDayStart, toYmd, TZ } from "./dates";
import { isContacted, isReplied, isWonFact, leadFacts, SENT_STATUSES } from "./funnel";
import { funnelFor } from "./vocab";
import { getSetting } from "./settings";

/** The team's time zone as a SQL literal. */
const TZ_SQL = sql.raw(`'${TZ.replace(/'/g, "")}'`);

export type ToolKind = "source" | "email";

export type ToolRow = {
  tool: string;
  kind: ToolKind;
  /** Times the tool ran that day; null when the GTM engine can't count it (Claude's research, collaborations). */
  runs: number | null;
  /** Posts found (listener tools only; null for the rest). */
  posts: number | null;
  /** Of those posts, how many the post check turned into leads. */
  postLeads: number;
  leads: number;
  reached: number;
  replied: number;
  calls: number;
  started: number;
  /** Credits used that day; null when the tool doesn't log credits. */
  credits: number | null;
  /** Emails found (email finders). */
  emails: number;
};

export type DayRuns = {
  /** When the morning founder brief landed (ISO), or null. */
  founderBrief: string | null;
  /** When the daily lead run's half of the brief landed (ISO), or null. */
  leadRun: string | null;
  hourly: number;
  hourlyFailed: number;
  /** Alert batches sent in (F5Bot, Google Alerts, AyeWatch) and lead imports from the morning run. */
  imports: number;
  importsFailed: number;
  claudeCalls: number;
  claudeUsd: number;
  emailsSent: number;
  dmsDone: number;
};

export type DayData = { date: string; rows: ToolRow[]; runs: DayRuns };

export type ToolInfo = { name: string; kind: ToolKind };

export type CalendarData = {
  days: DayData[];
  /** Outbound tools in their Channels order (lead sources first, then email finders). */
  tools: ToolInfo[];
  /** First day each brief half ever arrived, so older days don't show it as missed. */
  firstFounderBrief: string | null;
  firstLeadRun: string | null;
};

/** "Google Alerts", "google-alerts" and "googlealerts" are the same tool. */
export function toolKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** tool_usage names → tool key ("hunter_verify" counts for Hunter; "anthropic" is the engine's own Claude). */
function usageKey(tool: string): string {
  return toolKey(tool.split("_")[0] ?? tool);
}

const LISTENERS = new Set(["snitchfeed", "f5bot", "ayewatch", "googlealerts"]);

function emptyRow(tool: string, kind: ToolKind): ToolRow {
  return { tool, kind, runs: null, posts: null, postLeads: 0, leads: 0, reached: 0, replied: 0, calls: 0, started: 0, credits: null, emails: 0 };
}

function emptyRuns(): DayRuns {
  return { founderBrief: null, leadRun: null, hourly: 0, hourlyFailed: 0, imports: 0, importsFailed: 0, claudeCalls: 0, claudeUsd: 0, emailsSent: 0, dmsDone: 0 };
}

/** IST "YYYY-MM-DD" of a timestamp column, in SQL. */
const istDay = (col: unknown) => sql<string>`to_char(${col} at time zone ${TZ_SQL}, 'YYYY-MM-DD')`;

/**
 * Every day from `from` to `to` (IST, inclusive), with a row per outbound tool
 * that did anything that day.
 */
export async function toolCalendar(from: string, to: string): Promise<CalendarData> {
  const db = await getDb();
  const start = istDayStart(from);
  const end = istDayStart(addDays(to, 1));
  // Raw SQL gets ISO strings: the production driver (postgres-js under Drizzle) can't send a Date there.
  const startIso = start.toISOString();
  const endIso = end.toISOString();
  const S = schema.signals;
  const TU = schema.toolUsage;
  const J = schema.jobRuns;
  const O = schema.outbox;
  const E = schema.leadEvents;
  const L = schema.leads;

  const [channels, facts, signals, usage, snitchTotals, jobs, firsts, sent, dms, finds] = await Promise.all([
    db
      .select({ name: schema.channels.name, kind: schema.channels.kind, direction: schema.channels.direction, sortOrder: schema.channels.sortOrder })
      .from(schema.channels)
      .orderBy(asc(schema.channels.sortOrder), asc(schema.channels.name)),
    leadFacts({ side: "client", since: from }),
    db
      .select({
        day: istDay(S.createdAt),
        source: S.source,
        n: sql<number>`count(*)::int`,
        leads: sql<number>`(count(*) filter (where ${S.status} = 'lead'))::int`,
        hours: sql<number>`count(distinct date_trunc('hour', ${S.createdAt}))::int`,
      })
      .from(S)
      .where(and(gte(S.createdAt, start), lt(S.createdAt, end)))
      .groupBy(sql`1`, S.source),
    db
      .select({
        day: sql<string>`${TU.date}::text`,
        tool: TU.tool,
        used: sql<number>`coalesce(sum(${TU.used}), 0)`.mapWith(Number),
        uses: sql<number>`(count(*) filter (where ${TU.used} > 0))::int`,
      })
      .from(TU)
      .where(and(gte(TU.date, from), lt(TU.date, addDays(to, 1))))
      .groupBy(TU.date, TU.tool),
    // The lead run reports SnitchFeed's credits left each morning (balanceAfter); a day's use is the drop.
    db
      .select({ day: sql<string>`${TU.date}::text`, total: TU.balanceAfter, at: TU.createdAt })
      .from(TU)
      .where(and(eq(TU.tool, "snitchfeed"), gte(TU.date, addDays(from, -40)), lt(TU.date, addDays(to, 2)), sql`${TU.balanceAfter} is not null`))
      .orderBy(asc(TU.createdAt)),
    db
      .select({ job: J.job, status: J.status, stats: J.stats, startedAt: J.startedAt, finishedAt: J.finishedAt })
      .from(J)
      .where(and(gte(J.startedAt, start), lt(J.startedAt, end))),
    db
      .select({ part: sql<string>`coalesce(${J.stats}->>'part', 'whole')`, first: sql<string>`min(${J.startedAt})::text` })
      .from(J)
      .where(eq(J.job, "brief"))
      .groupBy(sql`1`),
    db
      .select({ day: istDay(O.sentAt), n: sql<number>`count(*)::int` })
      .from(O)
      .where(and(eq(O.side, "client"), inArray(O.status, [...SENT_STATUSES]), gte(O.sentAt, start), lt(O.sentAt, end)))
      .groupBy(sql`1`),
    db
      .select({ day: istDay(E.createdAt), n: sql<number>`count(distinct ${E.leadId})::int` })
      .from(E)
      .innerJoin(L, eq(L.id, E.leadId))
      .where(and(eq(L.side, "client"), eq(E.toStatus, "Contacted"), sql`${E.body} not like '%sent by email.'`, gte(E.createdAt, start), lt(E.createdAt, end)))
      .groupBy(sql`1`),
    // Emails found: a lead edit that set the email, or a lead added with one. Credited to its email source.
    db.execute<{ day: string; src: string; n: number }>(sql`
      select day, src, count(distinct lead_id)::int as n from (
        select to_char(${E.createdAt} at time zone ${TZ_SQL}, 'YYYY-MM-DD') as day, lower(${L.emailSource}) as src, ${L.id} as lead_id
        from ${E} join ${L} on ${L.id} = ${E.leadId}
        where ${E.type} = 'edit' and ${E.body} ~ '(Updated |, )email(,|\\.)' and ${L.email} <> '' and ${L.emailSource} <> ''
          and ${E.createdAt} >= ${startIso}::timestamptz and ${E.createdAt} < ${endIso}::timestamptz
        union all
        select to_char(${L.createdAt} at time zone ${TZ_SQL}, 'YYYY-MM-DD'), lower(${L.emailSource}), ${L.id}
        from ${L}
        where ${L.email} <> '' and ${L.emailSource} <> '' and ${L.createdAt} >= ${startIso}::timestamptz and ${L.createdAt} < ${endIso}::timestamptz
      ) x group by day, src
    `),
  ]);

  /* ---- tools ---- */
  const inbound = new Set(channels.filter((c) => c.direction === "Inbound").map((c) => toolKey(c.name)));
  const tools: ToolInfo[] = [];
  const names = new Map<string, ToolInfo>();
  for (const c of channels) {
    if (c.direction !== "Outbound") continue;
    const info: ToolInfo = { name: c.name, kind: c.kind === "email" ? "email" : "source" };
    names.set(toolKey(c.name), info);
    tools.push(info);
  }
  tools.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "source" ? -1 : 1));
  const finders = tools.filter((t) => t.kind === "email");

  /* ---- days ---- */
  const days = new Map<string, { rows: Map<string, ToolRow>; runs: DayRuns }>();
  for (let d = from; d <= to; d = addDays(d, 1)) days.set(d, { rows: new Map(), runs: emptyRuns() });
  const dayOf = (d: string) => days.get(d);
  /** The day's row for a tool, made on first use. Unknown names get their own row. */
  const row = (d: string, raw: string): ToolRow | null => {
    const day = dayOf(d);
    if (!day) return null;
    const key = toolKey(raw) || "notset";
    let r = day.rows.get(key);
    if (!r) {
      const info = names.get(key);
      r = emptyRow(info?.name ?? (raw.trim() || "Not set"), info?.kind ?? "source");
      day.rows.set(key, r);
    }
    return r;
  };

  // Leads and how far they got.
  const funnel = funnelFor("client");
  const callAt = funnel.indexOf("Call booked");
  for (const f of facts) {
    if (f.createdYmd > to) continue;
    if (f.source && inbound.has(toolKey(f.source))) continue;
    const r = row(f.createdYmd, f.source);
    if (!r) continue;
    r.leads += 1;
    if (isContacted(f)) r.reached += 1;
    if (isReplied(f)) r.replied += 1;
    if (f.reached >= callAt) r.calls += 1;
    if (isWonFact(f)) r.started += 1;
  }

  // Posts found by the listeners.
  const hoursWithPosts = new Map<string, number>();
  for (const s of signals) {
    const key = toolKey(s.source);
    if (key === "manual") continue;
    const r = row(s.day, s.source);
    if (!r) continue;
    r.posts = (r.posts ?? 0) + s.n;
    r.postLeads += s.leads;
    hoursWithPosts.set(`${s.day}|${key}`, s.hours);
  }

  // Credits.
  for (const u of usage) {
    const key = usageKey(u.tool);
    const day = dayOf(u.day);
    if (!day) continue;
    if (key === "anthropic") {
      day.runs.claudeCalls += u.uses;
      day.runs.claudeUsd += u.used;
      continue;
    }
    if (key === "snitchfeed") continue; // from the running totals below
    const r = row(u.day, names.get(key)?.name ?? u.tool);
    if (!r) continue;
    r.credits = (r.credits ?? 0) + u.used;
    r.runs = (r.runs ?? 0) + u.uses;
  }
  // SnitchFeed: the drop in credits left between two morning readings, credited to
  // the day before the later one (most of the 24 hours it covers). A rise means a
  // new month started, so that day used the monthly allowance minus what's left.
  const allowance = Number((await getSetting("tools.limits")).snitchfeed ?? 0);
  let prev: number | null = null;
  for (const t of snitchTotals) {
    const left = Number(t.total);
    if (!Number.isFinite(left)) continue;
    if (prev !== null) {
      const used = left <= prev ? prev - left : Math.max(0, allowance - left);
      const r = row(addDays(t.day, -1), "SnitchFeed");
      if (r) r.credits = Math.round(((r.credits ?? 0) + used) * 10) / 10;
    }
    prev = left;
  }

  // Runs.
  const newStyleImports = new Set<string>();
  for (const j of jobs) {
    const st = (j.stats ?? {}) as Record<string, unknown>;
    if (j.job === "ingest" && st.by === "signals") newStyleImports.add(toYmd(j.startedAt));
  }
  for (const j of jobs) {
    const d = toYmd(j.startedAt);
    const day = dayOf(d);
    if (!day) continue;
    const st = (j.stats ?? {}) as Record<string, unknown>;
    const failed = j.status === "failed";
    if (j.job === "listeners") {
      if (j.status === "skipped") continue;
      day.runs.hourly += 1;
      if (failed) day.runs.hourlyFailed += 1;
      const r = row(d, "SnitchFeed");
      if (r) r.runs = (r.runs ?? 0) + 1;
    } else if (j.job === "brief") {
      const at = (j.finishedAt ?? j.startedAt).toISOString();
      const part = typeof st.part === "string" ? st.part : "whole";
      if (part === "founder") day.runs.founderBrief ??= at;
      else day.runs.leadRun ??= at;
    } else if (j.job === "ingest") {
      day.runs.imports += 1;
      if (failed) day.runs.importsFailed += 1;
      if (st.by === "ayewatch") {
        const r = row(d, "AyeWatch");
        if (r) r.runs = (r.runs ?? 0) + 1;
      } else if (st.by === "signals" && st.sources && typeof st.sources === "object") {
        for (const [src, n] of Object.entries(st.sources as Record<string, unknown>)) {
          if (!Number(n) || toolKey(src) === "manual") continue;
          const r = row(d, src);
          if (r) r.runs = (r.runs ?? 0) + 1;
        }
      }
    } else if (j.job === "curate" && st.trigger === "ingest/signals" && !newStyleImports.has(d)) {
      // Older alert imports were only logged as their curation run.
      day.runs.imports += 1;
      if (failed) day.runs.importsFailed += 1;
    }
  }
  // Alert tools that sent posts before their sends were logged: count the hours they sent in.
  for (const [k, hours] of hoursWithPosts) {
    const [d, key] = k.split("|");
    if (key === "snitchfeed" || key === "ayewatch" || newStyleImports.has(d)) continue;
    const r = dayOf(d)?.rows.get(key);
    if (r && r.runs === null && LISTENERS.has(key)) r.runs = hours;
  }

  for (const s of sent) {
    const day = dayOf(s.day);
    if (day) day.runs.emailsSent += s.n;
  }
  for (const m of dms) {
    const day = dayOf(m.day);
    if (day) day.runs.dmsDone += m.n;
  }

  // Emails found, credited to the finder named in the lead's email source ("Apollo", "Hunter (verified)").
  // postgres-js returns the rows as an array, PGlite as { rows }.
  type Find = { day: string; src: string; n: number };
  const findRows: Find[] = Array.isArray(finds) ? (finds as unknown as Find[]) : ((finds as unknown as { rows?: Find[] }).rows ?? []);
  for (const f of findRows) {
    const src = toolKey(String(f.src ?? ""));
    const finder = finders.find((t) => src.startsWith(toolKey(t.name)));
    if (!finder) continue;
    const r = row(String(f.day), finder.name);
    if (r) r.emails += Number(f.n) || 0;
  }

  const firstOf = (part: string) => {
    const v = firsts.find((x) => x.part === part)?.first;
    return v ? toYmd(new Date(v)) : null;
  };
  const leadFirsts = [firstOf("leads"), firstOf("whole")].filter((x): x is string => Boolean(x)).sort();

  return {
    days: [...days].map(([date, d]) => ({ date, rows: [...d.rows.values()], runs: d.runs })),
    tools,
    firstFounderBrief: firstOf("founder"),
    firstLeadRun: leadFirsts[0] ?? null,
  };
}

/** Add days together (the month's total). Runs add up; brief times are dropped. */
export function sumDays(days: DayData[]): DayData {
  const rows = new Map<string, ToolRow>();
  const runs = emptyRuns();
  const add = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
  for (const d of days) {
    for (const r of d.rows) {
      const key = toolKey(r.tool);
      const t = rows.get(key) ?? emptyRow(r.tool, r.kind);
      t.runs = add(t.runs, r.runs);
      t.posts = add(t.posts, r.posts);
      t.credits = add(t.credits, r.credits);
      t.postLeads += r.postLeads;
      t.leads += r.leads;
      t.reached += r.reached;
      t.replied += r.replied;
      t.calls += r.calls;
      t.started += r.started;
      t.emails += r.emails;
      rows.set(key, t);
    }
    runs.hourly += d.runs.hourly;
    runs.hourlyFailed += d.runs.hourlyFailed;
    runs.imports += d.runs.imports;
    runs.importsFailed += d.runs.importsFailed;
    runs.claudeCalls += d.runs.claudeCalls;
    runs.claudeUsd += d.runs.claudeUsd;
    runs.emailsSent += d.runs.emailsSent;
    runs.dmsDone += d.runs.dmsDone;
  }
  for (const t of rows.values()) if (t.credits !== null) t.credits = Math.round(t.credits * 100) / 100;
  return { date: "month", rows: [...rows.values()], runs };
}
