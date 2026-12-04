import { and, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import { History, Trash2 } from "lucide-react";
import { getDb, schema } from "@/db";
import { can, requirePermission } from "@/lib/auth";
import { aiBudget, budgetMessage, type AiBudget } from "@/lib/ai-budget";
import { COUNTS_TOWARD, creditPlan, planMonth, type CreditPlan } from "@/lib/credit-plan";

/** CreditPlan with the period info for the card display */
type CreditPlanWithPeriod = CreditPlan & {
  start: string;
  next: string;
};
import { daysBetween, fmtDate, fmtDateTime, todayIST, weekStart } from "@/lib/dates";
import { fmtNum, truncate } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { TOOLS } from "@/lib/vocab";
import { ButtonLink, Card, CardBody, CardHeader, EmptyState, Notice, PageHeader, StatusPill, Table, TD, TH, THead, TR } from "@/components/ui";
import { ActionModal } from "@/components/admin/action-modal";
import { InfoModal } from "@/components/admin/info-modal";
import { Meter, usedPct } from "@/components/admin/meter";
import { ShowMoreRows } from "@/components/admin/show-more-rows";
import { deleteUsage } from "./actions";

export const metadata = { title: "Tools & credits" };

/** Hunter verifications are logged as "hunter_verify" (in Hunter credits) and count toward Hunter's plan. */
const TOOL_LABEL: Record<string, string> = { ...Object.fromEntries(TOOLS.map((t) => [t.key, t.label])), hunter_verify: "Hunter (verify)" };
const TOOL_UNIT: Record<string, string> = { ...Object.fromEntries(TOOLS.map((t) => [t.key, t.unit])), hunter_verify: "credits" };
/** Shown in their own cards at the top, not in the free plans table. */
const OWN_CARD = new Set(["crustdata", "anthropic"]);

function fmtAmount(n: number, unit: string): string {
  if (unit === "USD") return `$${n.toFixed(2)}`;
  return fmtNum(Math.round(n * 100) / 100);
}

function duration(start: Date, end: Date | null, status: string): string {
  if (!end) return status === "running" ? "still running" : "–";
  const s = Math.round((end.getTime() - start.getTime()) / 1000);
  if (s < 1) return "under 1 s";
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ""}`.trim();
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
}

/** Plain names for the scheduled jobs in job_runs. */
const JOB_LABEL: Record<string, string> = { listeners: "Hourly listeners", curate: "Post check", brief: "Brief", ingest: "Import", "credit-guard": "Credit guard" };

/** Counts in a run's stats, in plain words ("2 fetched, 2 added"). Zeros are left out. */
const COUNT_WORDS: Record<string, string> = {
  received: "received",
  fetched: "fetched",
  curated: "checked",
  inserted: "added",
  created: "added",
  leads: "leads",
  duplicates: "duplicates",
  skipped: "skipped",
  rejected: "rejected",
  invalid: "invalid",
  suppressed: "on the never-email list",
  alreadyContacted: "already contacted",
  errors: "errors",
};
/** Technical stats nobody needs to read. */
const HIDDEN_STATS = new Set(["updateId", "ms", "trigger", "tool"]);

function statsSummary(stats: Record<string, unknown> | null): string {
  if (!stats) return "";
  const counts: string[] = [];
  const text: string[] = [];
  for (const [k, v] of Object.entries(stats)) {
    if (HIDDEN_STATS.has(k) || v === null || v === undefined || v === "") continue;
    if (COUNT_WORDS[k] && typeof v === "number") {
      if (v) counts.push(`${fmtNum(v)} ${COUNT_WORDS[k]}`);
    } else if (k === "by" || k === "topic" || k === "source") {
      text.unshift(String(v));
    } else if (Array.isArray(v)) {
      if (v.length) text.push(v.map(String).join(" "));
    } else if (k === "skippedReason" || k === "notes") {
      text.push(String(v));
    } else {
      text.push(`${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
    }
  }
  return [counts.length ? counts.join(", ") : "Nothing new", ...text].join(" · ");
}

/** A small label + number, used inside the Crustdata card. */
function Mini({ label, value, of }: { label: string; value: string; of?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[12.5px] text-muted">{label}</p>
      <p className="mt-0.5 text-[15px] font-semibold tabular-nums text-ink">
        {value}
        {of ? <span className="font-normal text-muted"> / {of}</span> : null}
      </p>
    </div>
  );
}

/** Spent vs a limit, with a meter. */
function Spend({ label, used, limit }: { label: string; used: number; limit: number }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[13.5px] text-ink-2">{label}</p>
        <p className="text-[13.5px] tabular-nums text-ink-2">
          <span className="font-semibold text-ink">{fmtAmount(used, "USD")}</span>
          {limit > 0 ? <> of ${limit.toFixed(2)}</> : " (no limit)"}
          {usedPct(used, limit) ? <span className="text-muted"> · {usedPct(used, limit)}</span> : null}
        </p>
      </div>
      <Meter used={used} limit={limit > 0 ? limit : null} className="mt-1.5" />
    </div>
  );
}

export default async function ToolsPage() {
  const user = await requirePermission("tools.view");
  const canDelete = can(user, "playbook.edit");
  const canSettings = can(user, "settings.manage");
  const today = todayIST();

  let ai: Required<AiBudget> = { spentTodayUsd: 0, spentUsd: 0, budgetUsd: 0, dailyBudgetUsd: 0, dailyLimitUsd: 0, over: false, limit: null, leftUsd: null, nearer: null };
  let cp: CreditPlanWithPeriod = { date: today, tolerancePct: 0, tools: {}, snitchfeed: null, snitchfeedChangesAllowed: false, start: today, next: today };
  let planUsed: { tool: string; used: number }[] = [];
  let todayUsed: { tool: string; used: number }[] = [];
  let crustWeek: { used: number } = { used: 0 };
  let crustMonth: { used: number } = { used: 0 };
  let lastBalance: { balance: number | null; date: string } | null = null;
  let recent: (typeof schema.toolUsage.$inferSelect)[] = [];
  let runs: (typeof schema.jobRuns.$inferSelect)[] = [];
  let people: { email: string; name: string }[] = [];
  let s: { "tools.planRenewDay": number | null; "tools.limits": Record<string, number | null>; "tools.crustdataWeekly": number | null; "tools.dailyCaps": Record<string, number | null> } = { "tools.planRenewDay": null, "tools.limits": {}, "tools.crustdataWeekly": null, "tools.dailyCaps": {} };

  // start/next will be computed from planRenewDay, initialized here for the fallback case
  let planRenewDay = 0;
  let planRenewResult: { start: string; next: string } = { start: today, next: today };

  try {
    const db = await getDb();
    s = await getSettings(["tools.planRenewDay", "tools.limits", "tools.crustdataWeekly", "tools.dailyCaps"]);
    planRenewDay = s["tools.planRenewDay"] ?? 0;
    planRenewResult = planMonth(today, planRenewDay);
    const planRenewStart = planRenewResult.start;
    const planRenewNext = planRenewResult.next;
    const week = weekStart(today);
    const monthStart = `${today.slice(0, 7)}-01`;
    const sum = sql<number>`coalesce(sum(${schema.toolUsage.used}), 0)`.mapWith(Number);
    const tu = schema.toolUsage;
    const crust = eq(tu.tool, "crustdata");

    const results = await Promise.all([
      aiBudget(),
      creditPlan(today),
      db.select({ tool: tu.tool, used: sum }).from(tu).where(gte(tu.date, planRenewStart)).groupBy(tu.tool),
      db.select({ tool: tu.tool, used: sum }).from(tu).where(eq(tu.date, today)).groupBy(tu.tool),
      db.select({ used: sum }).from(tu).where(and(crust, gte(tu.date, week))),
      db.select({ used: sum }).from(tu).where(and(crust, gte(tu.date, monthStart))),
      db
        .select({ balance: tu.balanceAfter, date: tu.date })
        .from(tu)
        .where(and(crust, isNotNull(tu.balanceAfter)))
        .orderBy(desc(tu.date), desc(tu.createdAt))
        .limit(1),
      db.select().from(tu).orderBy(desc(tu.date), desc(tu.createdAt)).limit(30),
      db.select().from(schema.jobRuns).orderBy(desc(schema.jobRuns.startedAt)).limit(20),
      db.select({ email: schema.users.email, name: schema.users.name }).from(schema.users),
    ]);
    ai = results[0];
    cp = { ...results[1], start: planRenewStart, next: planRenewNext };
    planUsed = results[2];
    todayUsed = results[3];
    crustWeek = { used: (results[4] as { used: number }[]).reduce((n, r) => n + r.used, 0) };
    crustMonth = { used: (results[5] as { used: number }[]).reduce((n, r) => n + r.used, 0) };
    lastBalance = results[6][0] ?? null;
    recent = results[7];
    runs = results[8];
    people = results[9];
  } catch (error) {
    console.error("ToolsPage database error:", error);
  }
  const names = new Map(people.map((p) => [p.email, p.name]));
  const nameOf = (email: string) => names.get(email) || email.split("@")[0];

  const usedToday = (key: string) => todayUsed.filter((r) => (COUNTS_TOWARD[r.tool] ?? r.tool) === key).reduce((n, r) => n + r.used, 0);
  const limits = s["tools.limits"] ?? {};
  const planTools = TOOLS.filter((t) => !OWN_CARD.has(t.key) && typeof limits[t.key] === "number").map((t) => {
    const used = planUsed.filter((r) => (COUNTS_TOWARD[r.tool] ?? r.tool) === t.key).reduce((n, r) => n + r.used, 0);
    const limit = limits[t.key];
    const p = cp.tools[t.key];
    return { ...t, used, limit, left: typeof limit === "number" ? limit - used : undefined, target: p?.target ?? null, stopAt: p?.stopAt ?? null };
  });
  const daysLeft = daysBetween(today, planRenewResult.next);
  const crustWeekly = s["tools.crustdataWeekly"];
  const crustPlan = cp.tools.crustdata;
  const tol = cp.tolerancePct;
  const failedRuns = runs.filter((r) => r.status === "failed" || r.status === "error").length;

  return (
    <div>
      <PageHeader
        title="Tools & credits"
        description="What each lead tool has left, so the morning run never runs out halfway. Claude logs its own usage."
        actions={
          <>
            <InfoModal
              label={failedRuns ? `Automated runs (${failedRuns} failed)` : "Automated runs"}
              icon={<History size={15} aria-hidden />}
              title="Automated runs"
              description="The last 20 runs: hourly listeners, the post check, the brief and imports."
            >
              <RunsTable runs={runs} />
            </InfoModal>
            {canSettings ? (
              <ButtonLink href="/settings?tab=tools" variant="outline">
                Change limits
              </ButtonLink>
            ) : null}
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Crustdata" description="Paid credits for client leads" />
          <CardBody>
            <p className="font-display text-[30px] leading-none font-semibold tabular-nums text-ink">
              {lastBalance?.balance !== null && lastBalance?.balance !== undefined ? fmtNum(lastBalance.balance) : "–"}
              <span className="ml-1.5 text-[15px] font-medium text-muted">credits left</span>
            </p>
            <p className="mt-1 text-[12.5px] text-muted">{lastBalance ? `Balance as of ${fmtDate(lastBalance.date)}` : "No balance logged yet"}</p>
            <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line/70 pt-3">
              <Mini
                label="Today"
                value={fmtAmount(usedToday("crustdata"), "credits")}
                of={crustPlan?.target !== null && crustPlan?.target !== undefined ? fmtAmount(crustPlan.target, "credits") : undefined}
              />
              <Mini label="This week" value={fmtAmount(crustWeek.used, "credits")} of={crustWeekly ? fmtNum(crustWeekly) : undefined} />
              <Mini label="This month" value={fmtAmount(crustMonth.used, "credits")} />
            </div>
            {crustPlan?.stopAt !== null && crustPlan?.stopAt !== undefined ? (
              <p className="mt-3 text-[12.5px] text-muted">
                {crustPlan.target
                  ? `Today's target is ${fmtAmount(crustPlan.target, "credits")} credits. The credit guard blocks any Crustdata call past ${fmtAmount(crustPlan.stopAt, "credits")}.`
                  : "No Crustdata today: the credit guard blocks every paid Crustdata call."}
              </p>
            ) : null}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Claude API" description="Every Claude call the GTM engine makes" />
          <CardBody className="space-y-4">
            <Spend label="Today" used={ai.spentTodayUsd} limit={ai.dailyLimitUsd ?? 0} />
            <Spend label="This month" used={ai.spentUsd} limit={ai.budgetUsd} />
            {ai.over ? <Notice tone="bad">{budgetMessage(ai)}</Notice> : null}
          </CardBody>
        </Card>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.15fr_1fr]">
        <Card className="overflow-hidden self-start">
          <CardHeader
            title="Free plans this month"
            description={`Started ${fmtDate(planRenewResult.start)}, renews ${fmtDate(planRenewResult.next)} (in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}). Today's target keeps the month on plan; the credit guard blocks a paid call past the target + ${fmtNum(tol)}%.`}
          />
          {planTools.length ? (
            <Table>
              <THead>
                <tr>
                  <TH>Tool</TH>
                  <TH className="w-[38%]">Used</TH>
                  <TH className="text-right">Left</TH>
                  <TH className="text-right">Today / target</TH>
                </tr>
              </THead>
              <tbody>
                {planTools.map((t) => (
                  <TR key={t.key}>
                    <TD className="font-semibold whitespace-nowrap text-ink">{t.label}</TD>
                    <TD>
                      <p className="text-[13px] tabular-nums text-ink-2">
                        <span className="font-semibold text-ink">{fmtAmount(t.used, t.unit)}</span> of {fmtNum(t.limit)} {t.unit}
                      </p>
                      <Meter used={t.used} limit={t.limit} className="mt-1.5" />
                    </TD>
                    <TD className={t.left !== undefined && t.left <= 0 ? "text-right font-semibold tabular-nums text-bad" : "text-right tabular-nums text-ink"}>
                      {t.left === undefined ? "–" : t.left <= 0 ? "None" : fmtAmount(t.left, t.unit)}
                    </TD>
                    <TD className="text-right whitespace-nowrap tabular-nums text-ink-2">
                      {fmtAmount(usedToday(t.key), t.unit)}
                      {t.target !== null ? <span className="text-muted"> / {fmtAmount(t.target, t.unit)}</span> : null}
                      {t.stopAt !== null ? <span className="block text-[12px] text-muted">stops at {fmtAmount(t.stopAt, t.unit)}</span> : null}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState title="No monthly limits set">An admin can add each tool&apos;s monthly limit in Settings.</EmptyState>
          )}
        </Card>

        <Card className="overflow-hidden self-start">
          <CardHeader title="Recent usage" description="What Claude logged, newest first" />
          {recent.length ? (
            <Table>
              <THead>
                <tr>
                  <TH>Date</TH>
                  <TH>Tool</TH>
                  <TH className="text-right">Used</TH>
                  {canDelete ? (
                    <TH className="w-0">
                      <span className="sr-only">Delete</span>
                    </TH>
                  ) : null}
                </tr>
              </THead>
              <ShowMoreRows colSpan={canDelete ? 4 : 3}>
                {recent.map((r) => (
                  <TR key={r.id}>
                    <TD className="whitespace-nowrap">{fmtDate(r.date)}</TD>
                    <TD className="w-full">
                      <p className="font-medium text-ink">{TOOL_LABEL[r.tool] ?? r.tool}</p>
                      {r.notes || r.createdBy !== "claude" ? (
                        <p className="line-clamp-2 text-[12.5px] text-muted" title={r.notes}>
                          {[r.notes, r.createdBy !== "claude" ? `by ${nameOf(r.createdBy)}` : ""].filter(Boolean).join(" · ")}
                        </p>
                      ) : null}
                    </TD>
                    <TD className="text-right whitespace-nowrap tabular-nums">
                      {fmtAmount(r.used, TOOL_UNIT[r.tool] ?? "")}
                      {r.balanceAfter !== null ? <span className="block text-[12px] text-muted">{fmtNum(r.balanceAfter)} left</span> : null}
                    </TD>
                    {canDelete ? (
                      <TD className="py-2">
                        <ActionModal
                          label={null}
                          icon={<Trash2 size={14} aria-hidden />}
                          variant="ghost"
                          size="icon"
                          ariaLabel={`Delete this ${TOOL_LABEL[r.tool] ?? r.tool} entry`}
                          title="Delete this usage entry?"
                          description="Only for a wrong or duplicate log. The credits it counted come back on this page and in the morning run's caps."
                          action={deleteUsage}
                          submitLabel="Delete"
                          pendingText="Deleting…"
                          submitVariant="danger"
                        >
                          <input type="hidden" name="id" value={r.id} />
                          <p className="rounded-[10px] bg-cream px-3 py-2 text-[13.5px] text-ink-2">
                            {fmtDate(r.date)} · {TOOL_LABEL[r.tool] ?? r.tool} · {fmtAmount(r.used, TOOL_UNIT[r.tool] ?? "")} {TOOL_UNIT[r.tool] ?? ""}
                            {r.notes ? <span className="block text-muted">{truncate(r.notes, 120)}</span> : null}
                          </p>
                        </ActionModal>
                      </TD>
                    ) : null}
                  </TR>
                ))}
              </ShowMoreRows>
            </Table>
          ) : (
            <EmptyState title="No usage logged yet">Claude logs credits here after each run that uses a paid or limited tool.</EmptyState>
          )}
        </Card>
      </div>
    </div>
  );
}

function RunsTable({ runs }: { runs: (typeof schema.jobRuns.$inferSelect)[] }) {
  if (!runs.length) {
    return <EmptyState title="No automated runs yet">Each scheduled run (listeners, curation, the brief) records itself here.</EmptyState>;
  }
  return (
    <div className="-mx-5 border-y border-line">
      <Table>
        <THead>
          <tr>
            <TH>Job</TH>
            <TH>Status</TH>
            <TH>Started</TH>
            <TH>What happened</TH>
          </tr>
        </THead>
        <ShowMoreRows colSpan={4} initial={8}>
          {runs.map((r) => (
            <TR key={r.id}>
              <TD className="whitespace-nowrap font-medium text-ink">{JOB_LABEL[r.job] ?? r.job}</TD>
              <TD>
                <StatusPill status={r.status} />
              </TD>
              <TD className="whitespace-nowrap">
                {fmtDateTime(r.startedAt)}
                <span className="block text-[12px] text-muted">{duration(r.startedAt, r.finishedAt, r.status)}</span>
              </TD>
              <TD className="min-w-[220px]">
                {r.stats ? <p className="text-ink-2">{truncate(statsSummary(r.stats), 240)}</p> : null}
                {r.error ? <p className="mt-0.5 text-bad">{truncate(r.error, 240)}</p> : null}
                {!r.error && !r.stats ? <span className="text-muted">–</span> : null}
              </TD>
            </TR>
          ))}
        </ShowMoreRows>
      </Table>
    </div>
  );
}
