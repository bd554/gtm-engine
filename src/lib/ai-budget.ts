/**
 * The Claude API budget (Settings → Tool limits): $20 a month and $1 a day by default.
 * Every Claude call the app makes is logged in toolUsage as tool "anthropic"
 * with its estimated cost in USD. Once this IST month's total reaches the
 * monthly budget, or today's total reaches the daily one, the app stops making
 * new Claude calls until the limit resets (midnight IST, or the 1st) or is
 * raised: listener posts wait (they are not rejected) and screenshot reading
 * falls back to typing the numbers in.
 *
 * Today's limit is the smaller of the daily budget and what's left this month ÷
 * the days left (today included), plus the credit tolerance (5%), so the month
 * stays on plan: a day that spent more makes the next days a little smaller.
 */
import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { daysBetween, todayIST } from "./dates";
import { getSettings } from "./settings";

export type AiBudget = {
  budgetUsd: number;
  spentUsd: number;
  dailyBudgetUsd: number;
  /** Today's hard limit: min(daily budget, month left ÷ days left) + tolerance (null = no limit) */
  dailyLimitUsd: number | null;
  spentTodayUsd: number;
  /** Either limit is reached. */
  over: boolean;
  /** Which limit stopped it, when over. */
  limit: "month" | "day" | null;
  /** Dollars left before the nearer limit, or null when neither limit is set. */
  leftUsd: number | null;
  /** The limit that leftUsd belongs to. */
  nearer: "month" | "day" | null;
};

export async function aiBudget(): Promise<AiBudget> {
  const s = await getSettings(["ai.monthlyBudgetUsd", "ai.dailyBudgetUsd", "tools.capTolerancePct"]);
  const budgetUsd = Number(s["ai.monthlyBudgetUsd"]) || 0;
  const dailyBudgetUsd = Number(s["ai.dailyBudgetUsd"]) || 0;
  const tolerance = Math.max(0, Number(s["tools.capTolerancePct"]) || 0) / 100;
  const today = todayIST();
  const monthStart = `${today.slice(0, 7)}-01`;
  const tu = schema.toolUsage;

  let spentUsd = 0;
  let spentTodayUsd = 0;
  try {
    const db = await getDb();
    const [row] = await db
      .select({
        spent: sql<number>`coalesce(sum(${tu.used}), 0)::float`,
        spentToday: sql<number>`coalesce(sum(case when ${tu.date} = ${today} then ${tu.used} else 0 end), 0)::float`,
      })
      .from(tu)
      .where(and(eq(tu.tool, "anthropic"), gte(tu.date, monthStart)));
    spentUsd = Number(row?.spent) || 0;
    spentTodayUsd = Number(row?.spentToday) || 0;
  } catch (error) {
    console.error("aiBudget database error:", error);
  }

  // A budget of 0 means "no limit".
  const monthLeft = budgetUsd > 0 ? budgetUsd - spentUsd : null;
  const [y, m] = today.split("-").map(Number);
  const nextMonth = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const daysLeft = Math.max(1, daysBetween(today, nextMonth));
  const fairShare = budgetUsd > 0 ? Math.max(0, budgetUsd - (spentUsd - spentTodayUsd)) / daysLeft : null;
  const dailyCap = dailyBudgetUsd > 0 ? dailyBudgetUsd : null;
  const target = fairShare === null ? dailyCap : dailyCap === null ? fairShare : Math.min(dailyCap, fairShare);
  const dailyLimitUsd = target === null ? null : Math.round(target * (1 + tolerance) * 100) / 100;
  const dayLeft = dailyLimitUsd !== null ? dailyLimitUsd - spentTodayUsd : null;
  const nearer = dayLeft !== null && (monthLeft === null || dayLeft < monthLeft) ? "day" : monthLeft !== null ? "month" : null;
  const leftUsd = nearer === "day" ? Math.max(0, dayLeft ?? 0) : nearer === "month" ? Math.max(0, monthLeft ?? 0) : null;
  const limit = monthLeft !== null && monthLeft <= 0 ? "month" : dayLeft !== null && dayLeft <= 0 ? "day" : null;
  return { budgetUsd, spentUsd, dailyBudgetUsd, dailyLimitUsd, spentTodayUsd, over: limit !== null, limit, leftUsd, nearer };
}

/** Why Claude calls stopped: the limit that was hit, or the nearer one when a run used up what was left. */
export function budgetMessage(b: AiBudget): string {
  if ((b.limit ?? b.nearer) === "day") {
    return `Today's Claude limit of $${(b.dailyLimitUsd ?? b.dailyBudgetUsd).toFixed(2)} is used up ($${b.spentTodayUsd.toFixed(2)} spent). New posts wait and are sorted after midnight, or raise the daily limit in Settings.`;
  }
  return `This month's Claude budget of $${b.budgetUsd.toFixed(2)} is used up ($${b.spentUsd.toFixed(2)} spent). Raise it in Settings, or it resets on the 1st.`;
}
