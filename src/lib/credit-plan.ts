/**
 * The credit plan: how much each paid or limited tool may use today, so each
 * month's (or week's) credits last the whole period.
 *
 * For every tool:
 *   fair share = what's left in the period ÷ the run days left (today included)
 *   target     = the smaller of the fair share and the daily cap in Settings
 *   stop at    = target + the tolerance (5% by default)
 *
 * A day may go up to "stop at" and no further. Because the fair share is worked
 * out again every day from what's actually left, a day that used a little more
 * makes the next days a little smaller, so the period total stays on plan.
 *
 * The hard stop itself runs where Claude runs: a Claude Code hook (credit guard)
 * fetches this plan from GET /api/agent/caps before every Crustdata, Apollo,
 * Hunter, Prospeo, Lusha or TheirStack call, and blocks any call that would go
 * past "stop at". SnitchFeed spends on its own schedule, so it gets a line for
 * the month instead (see `snitchfeedPace`), and the hourly run pauses the
 * hiring-posts search while it's more than the tolerance ahead of that line.
 * Claude API calls in the GTM engine are stopped in code (`aiBudget`).
 */
import "server-only";
import { and, desc, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { addDays, daysBetween, parseYmd, todayIST, weekStart } from "./dates";
import { getSettings } from "./settings";
import { TOOLS } from "./vocab";

/** Hunter verifications are logged as "hunter_verify" and count toward Hunter's plan. */
export const COUNTS_TOWARD: Record<string, string> = { hunter_verify: "hunter" };

/**
 * Which weekdays a tool is meant to be used (0 Sunday ... 6 Saturday). The daily lead run is
 * Monday to Saturday; the hourly email lookups run every day; Crustdata's days come from
 * Settings.
 */
type RunDays = "mon-sat" | "daily" | number[];
const RUN_DAYS: Record<string, RunDays> = {
  theirstack: "mon-sat",
  apollo: "daily",
  hunter: "daily",
  prospeo: "daily",
  lusha: "daily",
  snitchfeed: "daily",
  anthropic: "daily",
};

export type ToolPlan = {
  tool: string;
  label: string;
  unit: string;
  /** "plan month" (free plans, renew day in Settings), "week" (Crustdata, Monday to Sunday), "month" (Claude, calendar month), "SnitchFeed month" */
  period: "plan month" | "week" | "month" | "SnitchFeed month";
  periodStart: string;
  /** The day the next period starts */
  periodEnd: string;
  /** Credits for the whole period, or null when no limit is set */
  allowance: number | null;
  /** Used this period before today (from the usage the runs log) */
  usedBefore: number;
  usedToday: number;
  /** Run days left in the period, today included (0 on a Sunday for Monday-to-Saturday tools) */
  runDaysLeft: number;
  /** What's left ÷ run days left, or null when there's no period limit */
  fairShare: number | null;
  /** The most in one day, from Settings (null = none) */
  cap: number | null;
  /** What today should use */
  target: number | null;
  /** The hard stop for today: target + tolerance */
  stopAt: number | null;
  /** stopAt − usedToday, never below 0 */
  leftToday: number | null;
};

export type SnitchfeedPace = {
  allowance: number;
  periodStart: string;
  periodEnd: string;
  periodDays: number;
  /** 1 on the first day of the period */
  dayOfPeriod: number;
  /** Credits the month may have used by the end of today */
  lineToday: number;
  /** lineToday + tolerance: past this, pause the search below */
  stopLineToday: number;
  /** The search to pause when ahead of the line (the hiring-posts topic; live asks are never paused) */
  pauseTopicId: number;
  /** Credits used this period, from the latest reading the runs logged (null if none this period) */
  lastReading: { date: string; used: number } | null;
};

export type CreditPlan = {
  date: string;
  tolerancePct: number;
  tools: Record<string, ToolPlan>;
  snitchfeed: SnitchfeedPace | null;
  /** An admin allowed SnitchFeed search changes and one-off searches for today in Settings */
  snitchfeedChangesAllowed: boolean;
};

function ymd(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * A plan that renews on `renewDay` each month (the last day in shorter months).
 * Returns the IST date the current period started and the next renewal.
 */
export function planMonth(today: string, renewDay: number): { start: string; next: string } {
  const [y, m, d] = today.split("-").map(Number);
  const dayIn = (yy: number, mm: number) => Math.min(Math.max(1, renewDay), daysInMonth(yy, mm));
  let sy = y;
  let sm = m;
  if (d < dayIn(y, m)) {
    sm -= 1;
    if (sm === 0) {
      sm = 12;
      sy -= 1;
    }
  }
  let ny = sy;
  let nm = sm + 1;
  if (nm === 13) {
    nm = 1;
    ny += 1;
  }
  return { start: ymd(sy, sm, dayIn(sy, sm)), next: ymd(ny, nm, dayIn(ny, nm)) };
}

/** Run days from `from` (included) to `to` (excluded). */
function isRunDayFor(day: string, kind: RunDays): boolean {
  const wd = parseYmd(day).getUTCDay();
  if (kind === "daily") return true;
  if (kind === "mon-sat") return wd !== 0;
  return kind.includes(wd);
}

function runDays(from: string, to: string, kind: RunDays): number {
  const n = Math.max(0, daysBetween(from, to));
  if (kind === "daily") return n;
  let count = 0;
  for (let i = 0; i < n; i++) if (isRunDayFor(addDays(from, i), kind)) count++;
  return count;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function planFor(input: {
  tool: string;
  period: ToolPlan["period"];
  start: string;
  end: string;
  today: string;
  allowance: number | null;
  cap: number | null;
  usedBefore: number;
  usedToday: number;
  tolerance: number;
  runDays?: RunDays;
}): ToolPlan {
  const meta = TOOLS.find((t) => t.key === input.tool);
  const kind = input.runDays ?? RUN_DAYS[input.tool] ?? "daily";
  const isRunDay = isRunDayFor(input.today, kind);
  const daysLeft = runDays(input.today, input.end, kind);
  const fairShare =
    input.allowance === null ? null : !isRunDay || daysLeft <= 0 ? 0 : Math.max(0, input.allowance - input.usedBefore) / daysLeft;
  const target = fairShare === null ? input.cap : input.cap === null ? fairShare : Math.min(input.cap, fairShare);
  const stopAt = target === null ? null : r2(target * (1 + input.tolerance));
  return {
    tool: input.tool,
    label: meta?.label ?? input.tool,
    unit: meta?.unit ?? "credits",
    period: input.period,
    periodStart: input.start,
    periodEnd: input.end,
    allowance: input.allowance,
    usedBefore: r2(input.usedBefore),
    usedToday: r2(input.usedToday),
    runDaysLeft: daysLeft,
    fairShare: fairShare === null ? null : r2(fairShare),
    cap: input.cap,
    target: target === null ? null : r2(target),
    stopAt,
    leftToday: stopAt === null ? null : r2(Math.max(0, stopAt - input.usedToday)),
  };
}

export async function creditPlan(today: string = todayIST()): Promise<CreditPlan> {
  const s = await getSettings([
    "tools.planRenewDay",
    "tools.limits",
    "tools.dailyCaps",
    "tools.crustdataWeekly",
    "tools.crustdataDays",
    "tools.crustdataRunDayCap",
    "tools.capTolerancePct",
    "tools.snitchfeedRenewDay",
    "tools.snitchfeedPauseTopicId",
    "tools.snitchfeedChangesOn",
    "ai.monthlyBudgetUsd",
    "ai.dailyBudgetUsd",
  ]);
  const tolerancePct = Math.max(0, Number(s["tools.capTolerancePct"]) || 0);
  const tolerance = tolerancePct / 100;
  const limits = s["tools.limits"] ?? {};
  const caps = s["tools.dailyCaps"] ?? {};
  const plan = planMonth(today, Number(s["tools.planRenewDay"]) || 21);
  const week = { start: weekStart(today), end: addDays(weekStart(today), 7) };
  const cal = planMonth(today, 1);
  const month = { start: cal.start, end: cal.next };

  // One query for every tool's use since the earliest period start.
  const from = [plan.start, week.start, month.start].sort()[0];
  const tu = schema.toolUsage;
  const db = await getDb();
  const rows = await db
    .select({ tool: tu.tool, date: tu.date, used: sql<number>`coalesce(sum(${tu.used}), 0)::float` })
    .from(tu)
    .where(and(gte(tu.date, from), lt(tu.date, addDays(today, 1))))
    .groupBy(tu.tool, tu.date);
  const used = (tool: string, start: string) => {
    let before = 0;
    let onDay = 0;
    for (const r of rows) {
      if ((COUNTS_TOWARD[r.tool] ?? r.tool) !== tool || r.date < start) continue;
      const n = Number(r.used) || 0;
      if (r.date === today) onDay += n;
      else before += n;
    }
    return { before, onDay };
  };

  const tools: Record<string, ToolPlan> = {};
  for (const tool of ["apollo", "hunter", "prospeo", "lusha", "theirstack"]) {
    const u = used(tool, plan.start);
    tools[tool] = planFor({
      tool,
      period: "plan month",
      start: plan.start,
      end: plan.next,
      today,
      allowance: typeof limits[tool] === "number" ? limits[tool] : null,
      cap: typeof caps[tool] === "number" ? caps[tool] : null,
      usedBefore: u.before,
      usedToday: u.onDay,
      tolerance,
    });
  }

  // Crustdata: paid credits, a weekly amount used on its run days (from
  // Settings), at most the run-day cap each.
  {
    const u = used("crustdata", week.start);
    const weekly = Number(s["tools.crustdataWeekly"]) || 0;
    const days = Array.isArray(s["tools.crustdataDays"]) ? (s["tools.crustdataDays"] as unknown[]).map(Number).filter((d) => d >= 0 && d <= 6) : [1, 4];
    const runDayCap = Number(s["tools.crustdataRunDayCap"]);
    const p = planFor({
      tool: "crustdata",
      period: "week",
      start: week.start,
      end: week.end,
      today,
      allowance: weekly > 0 ? weekly : null,
      cap: runDayCap > 0 ? runDayCap : typeof caps.crustdata === "number" ? caps.crustdata : null,
      usedBefore: u.before,
      usedToday: u.onDay,
      tolerance,
      runDays: days.length ? days : [1, 4],
    });
    tools.crustdata = p;
  }

  // Claude API in the GTM engine: calendar month, in US dollars.
  {
    const u = used("anthropic", month.start);
    const budget = Number(s["ai.monthlyBudgetUsd"]) || 0;
    const daily = Number(s["ai.dailyBudgetUsd"]) || 0;
    tools.anthropic = planFor({
      tool: "anthropic",
      period: "month",
      start: month.start,
      end: month.end,
      today,
      allowance: budget > 0 ? budget : null,
      cap: daily > 0 ? daily : null,
      usedBefore: u.before,
      usedToday: u.onDay,
      tolerance,
    });
  }

  // SnitchFeed: its own month (it renews on the day the Starter plan began).
  let snitchfeed: SnitchfeedPace | null = null;
  const sfAllowance = typeof limits.snitchfeed === "number" ? limits.snitchfeed : 0;
  if (sfAllowance > 0) {
    const sf = planMonth(today, Number(s["tools.snitchfeedRenewDay"]) || 28);
    const periodDays = Math.max(1, daysBetween(sf.start, sf.next));
    const dayOfPeriod = daysBetween(sf.start, today) + 1;
    const lineToday = (sfAllowance * dayOfPeriod) / periodDays;
    const [reading] = await db
      .select({ date: tu.date, left: tu.balanceAfter })
      .from(tu)
      .where(and(eq(tu.tool, "snitchfeed"), isNotNull(tu.balanceAfter), gte(tu.date, sf.start)))
      .orderBy(desc(tu.date), desc(tu.createdAt))
      .limit(1);
    snitchfeed = {
      allowance: sfAllowance,
      periodStart: sf.start,
      periodEnd: sf.next,
      periodDays,
      dayOfPeriod,
      lineToday: Math.round(lineToday),
      stopLineToday: Math.round(lineToday * (1 + tolerance)),
      pauseTopicId: Number(s["tools.snitchfeedPauseTopicId"]) || 0,
      lastReading: reading && reading.left !== null ? { date: reading.date, used: Math.max(0, sfAllowance - reading.left) } : null,
    };
  }

  return {
    date: today,
    tolerancePct,
    tools,
    snitchfeed,
    snitchfeedChangesAllowed: s["tools.snitchfeedChangesOn"] === today,
  };
}
