"use client";

/**
 * The Tool calendar's month grid and day panel (/outbound/calendar). The page
 * loads the whole month at once, so clicking a day only swaps the panel here:
 * no wait. The chosen day goes in the address (?day=), so a link opens it.
 */
import Link from "next/link";
import clsx from "clsx";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { DayData, DayRuns, ToolInfo, ToolRow } from "@/lib/tool-calendar";
import { fmtNum, fmtPct } from "@/lib/format";
import { Button, ButtonLink, Card, CardHeader, Stat, StatGrid, Table, TD, TH, THead, TR } from "@/components/ui";
import { LOCALE, TZ } from "@/lib/dates";

type Props = {
  month: string;
  monthName: string;
  first: string;
  last: string;
  gridStart: string;
  gridEnd: string;
  today: string;
  hourIST: number;
  prevMonth: string;
  nextMonth: string;
  /** Grid days up to today (future days aren't loaded). */
  days: DayData[];
  /** The month's days added up. */
  total: DayData;
  tools: ToolInfo[];
  firstFounderBrief: string | null;
  firstLeadRun: string | null;
  initial: string;
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const longFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const timeFmt = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true });

function utc(ymd: string): Date {
  return new Date(`${ymd}T00:00:00Z`);
}
function addDays(ymd: string, n: number): string {
  const d = utc(ymd);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function isSunday(ymd: string): boolean {
  return utc(ymd).getUTCDay() === 0;
}
function plural(n: number, one: string, many = `${one}s`): string {
  return `${fmtNum(n)} ${n === 1 ? one : many}`;
}
/** 2 → "2", 2.5 → "2.5", 0.333 → "0.33" */
function num(n: number): string {
  return Number.isInteger(n) ? fmtNum(n) : n < 10 ? String(Math.round(n * 100) / 100) : fmtNum(Math.round(n * 10) / 10);
}
/** A cost per lead or per email: 26.2 → "26", 2.12 → "2.1", 0.333 → "0.33" */
function per(n: number): string {
  return n >= 10 ? fmtNum(Math.round(n)) : n >= 1 ? String(Math.round(n * 10) / 10) : String(Math.round(n * 100) / 100);
}
function sumRows(rows: ToolRow[], key: "posts" | "postLeads" | "leads" | "reached" | "replied" | "calls" | "started"): number {
  return rows.reduce((n, r) => n + (r[key] ?? 0), 0);
}
function active(r: ToolRow): boolean {
  return r.leads > 0 || (r.posts ?? 0) > 0 || (r.runs ?? 0) > 0 || (r.credits ?? 0) > 0 || r.emails > 0;
}

type Brief = "in" | "missed" | "waiting" | "off" | "none";

export function ToolCalendar(p: Props) {
  const [sel, setSel] = useState(p.initial);
  const panel = useRef<HTMLDivElement>(null);
  const byDate = useMemo(() => new Map(p.days.map((d) => [d.date, d])), [p.days]);

  /** Did the founder brief / lead run arrive on this day, or was it expected and missing? */
  const briefState = (date: string, which: "founder" | "leads"): Brief => {
    const firstDay = which === "founder" ? p.firstFounderBrief : p.firstLeadRun;
    const d = byDate.get(date);
    if (d && (which === "founder" ? d.runs.founderBrief : d.runs.leadRun)) return "in";
    if (which === "leads" && isSunday(date)) return "off";
    if (!firstDay || date < firstDay || date > p.today) return "none";
    if (date === p.today) return p.hourIST < (which === "founder" ? 9 : 10) ? "waiting" : "missed";
    return "missed";
  };
  /** One dot per day: green when every run that was due came in, red when one missed or failed. */
  const health = (date: string): "ok" | "bad" | null => {
    const d = byDate.get(date);
    if (!d) return null;
    const states = [briefState(date, "founder"), briefState(date, "leads")];
    if (states.includes("missed") || d.runs.hourlyFailed > 0 || d.runs.importsFailed > 0) return "bad";
    return states.includes("in") ? "ok" : null;
  };

  const leadsOn = (date: string) => sumRows(byDate.get(date)?.rows ?? [], "leads");
  const inMonth = p.days.filter((d) => d.date >= p.first && d.date <= p.last);
  const most = Math.max(1, ...inMonth.map((d) => leadsOn(d.date)));

  const choose = (v: string) => {
    setSel(v);
    window.history.replaceState(null, "", `/outbound/calendar?month=${p.month}&day=${v}`);
    // Below the side-by-side layout the panel sits under the calendar: bring it into view.
    if (window.matchMedia("(max-width: 1279px)").matches) panel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Month view: how many days each brief came in, out of the days it was due.
  const briefCount = (which: "founder" | "leads") => {
    const due = inMonth.filter((d) => ["in", "missed"].includes(briefState(d.date, which)));
    return { in: due.filter((d) => briefState(d.date, which) === "in").length, due: due.length };
  };

  const grid: string[] = [];
  for (let d = p.gridStart; d <= p.gridEnd; d = addDays(d, 1)) grid.push(d);
  const isMonth = sel === "month";
  const data = isMonth ? p.total : byDate.get(sel);
  const thisMonth = p.today >= p.first && p.today <= p.last;
  const label = isMonth ? `${p.monthName.split(" ")[0]} ${thisMonth ? "so far" : ""}`.trim() : longFmt.format(utc(sel));
  const runsCard = data ? (
    <RunsCard
      runs={data.runs}
      label={label}
      founder={isMonth ? null : briefState(sel, "founder")}
      leadRun={isMonth ? null : briefState(sel, "leads")}
      monthBriefs={isMonth ? { founder: briefCount("founder"), leads: briefCount("leads") } : null}
      date={isMonth ? null : sel}
    />
  ) : null;

  return (
    <>
      {/* One toolbar row, like the Brief calendar: Today, the month arrows, the month, then Whole month. */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ButtonLink href="/outbound/calendar" variant="outline" size="md">
          Today
        </ButtonLink>
        <ButtonLink href={`/outbound/calendar?month=${p.prevMonth}`} variant="outline" size="md" className="w-10 px-0!" aria-label="Previous month">
          <ChevronLeft size={18} aria-hidden />
        </ButtonLink>
        <ButtonLink href={`/outbound/calendar?month=${p.nextMonth}`} variant="outline" size="md" className="w-10 px-0!" aria-label="Next month">
          <ChevronRight size={18} aria-hidden />
        </ButtonLink>
        <h2 className="mr-auto ml-1 font-display text-[19px] font-semibold tracking-[-0.01em] text-ink">{p.monthName}</h2>
        <Button variant={isMonth ? "primary" : "outline"} size="md" aria-pressed={isMonth} onClick={() => choose("month")} disabled={!inMonth.length}>
          {thisMonth ? "Month so far" : "Whole month"}
        </Button>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)]">
        <div className="min-w-0 space-y-4">
          <Card className="overflow-hidden">
            <div className="grid grid-cols-7" role="grid" aria-label={`${p.monthName}: client leads per day`}>
              {WEEKDAYS.map((w) => (
                <div key={w} role="columnheader" className="border-b border-line bg-cream/50 px-1 py-2 text-center text-[12px] font-medium text-muted">
                  <span className="sm:hidden">{w[0]}</span>
                  <span className="max-sm:hidden">{w}</span>
                </div>
              ))}
              {grid.map((date, i) => {
                const d = byDate.get(date);
                const leads = leadsOn(date);
                const posts = sumRows(d?.rows ?? [], "posts");
                const outside = date < p.first || date > p.last;
                const future = date > p.today;
                const chosen = sel === date;
                const dot = health(date);
                const heat = leads === 0 || outside ? "" : leads / most > 0.66 ? "bg-brand-soft" : leads / most > 0.33 ? "bg-brand-soft/60" : "bg-brand-soft/30";
                return (
                  <button
                    key={date}
                    type="button"
                    role="gridcell"
                    disabled={future}
                    aria-selected={chosen}
                    aria-label={`${longFmt.format(utc(date))}: ${plural(leads, "lead")}${posts ? `, ${plural(posts, "post")} found` : ""}${dot === "bad" ? ", a run missed or failed" : ""}`}
                    onClick={() => choose(date)}
                    className={clsx(
                      "@container relative flex min-h-[54px] min-w-0 flex-col items-start gap-0.5 px-1.5 py-1.5 text-left sm:min-h-[72px] sm:px-2",
                      i % 7 !== 6 && "border-r border-line/70",
                      i < grid.length - 7 && "border-b border-line/70",
                      outside && "bg-cream/40",
                      heat,
                      future ? "cursor-default" : "hover:bg-cream/80 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-ui",
                      chosen && "z-10 shadow-[inset_0_0_0_2px_var(--brand-ui)]",
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-1">
                      <span
                        className={clsx(
                          "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12.5px] font-semibold tabular-nums",
                          date === p.today ? "bg-brand-ui text-white" : outside || future ? "text-muted/70" : "text-ink",
                        )}
                      >
                        {Number(date.slice(8))}
                      </span>
                      {dot ? <span aria-hidden className={clsx("h-2 w-2 shrink-0 rounded-full", dot === "ok" ? "bg-ok" : "bg-bad")} /> : null}
                    </span>
                    {d && !future && (leads || posts) ? (
                      <>
                        <span className={clsx("pl-1 font-display text-[17px] leading-none font-semibold tabular-nums sm:text-[20px]", leads ? "text-ink" : "text-muted/60")}>
                          {fmtNum(leads)}
                        </span>
                        <span className="hidden pl-1 text-[11px] leading-tight whitespace-nowrap text-muted @min-[64px]:block">{posts ? `${fmtNum(posts)} posts` : leads === 1 ? "lead" : "leads"}</span>
                      </>
                    ) : null}
                  </button>
                );
              })}
            </div>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2.5 text-[12px] text-muted">
              <span>Big number = client leads that day</span>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="h-2 w-2 rounded-full bg-ok" /> Every run came in
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="h-2 w-2 rounded-full bg-bad" /> A run missed or failed
              </span>
            </p>
          </Card>
          {runsCard ? <div className="max-xl:hidden">{runsCard}</div> : null}
        </div>

        <div ref={panel} className="min-w-0 scroll-mt-20 xl:scroll-mt-4">
          {data ? (
            <DayPanel data={data} title={label} isToday={sel === p.today} isMonth={isMonth} tools={p.tools} runs={runsCard} />
          ) : (
            <Card className="px-5 py-8 text-center text-[14px] text-muted">Pick a day on the calendar.</Card>
          )}
        </div>
      </div>
    </>
  );
}

function DayPanel({
  data,
  title,
  isToday,
  isMonth,
  tools,
  runs,
}: {
  data: DayData;
  title: string;
  isToday: boolean;
  isMonth: boolean;
  tools: ToolInfo[];
  /** The runs card: shown here only when the calendar and panel are stacked. */
  runs: ReactNode;
}) {
  const sources = data.rows.filter((r) => r.kind === "source");
  const finders = data.rows.filter((r) => r.kind === "email");
  const busy = sources.filter(active).sort((a, b) => b.leads - a.leads || (b.posts ?? 0) - (a.posts ?? 0) || (b.runs ?? 0) - (a.runs ?? 0) || a.tool.localeCompare(b.tool));
  const busyFinders = finders.filter(active).sort((a, b) => b.emails - a.emails || (b.credits ?? 0) - (a.credits ?? 0) || a.tool.localeCompare(b.tool));
  const quiet = (kind: "source" | "email", shown: ToolRow[]) =>
    tools.filter((t) => t.kind === kind && !shown.some((r) => r.tool.toLowerCase() === t.name.toLowerCase())).map((t) => t.name);

  const posts = sumRows(sources, "posts");
  const postLeads = sumRows(sources, "postLeads");
  const leads = sumRows(sources, "leads");
  const reached = sumRows(sources, "reached");
  const replied = sumRows(sources, "replied");
  const calls = sumRows(sources, "calls");
  const started = sumRows(sources, "started");
  const when = isMonth ? "this month" : isToday ? "today" : "that day";

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-[21px] leading-tight font-semibold tracking-[-0.01em] text-ink">
          {title}
          {isToday ? <span className="ml-2 align-middle text-[13px] font-medium text-brand-text">Today</span> : null}
        </h2>
        <p className="mt-1 text-[13.5px] text-muted">
          Leads found {when}, and how far they have got since.
        </p>
      </div>

      <StatGrid cols={4}>
        <Stat label="Posts found" value={fmtNum(posts)} sub={posts ? `${fmtNum(postLeads)} became leads (${fmtPct(postLeads, posts)})` : "No posts"} />
        <Stat label="Leads" value={fmtNum(leads)} sub={leads ? `from ${plural(busy.filter((r) => r.leads).length, "tool")}` : "None yet"} emphasis={leads > 0} />
        <Stat label="Reached out" value={fmtNum(reached)} sub={leads ? `${fmtPct(reached, leads)} of leads · ${fmtNum(replied)} replied` : "–"} />
        <Stat label="Won" value={fmtNum(started)} sub={calls ? `${plural(calls, "call")} booked` : "No calls yet"} />
      </StatGrid>

      <Highlights rows={busy} />

      <Card className="overflow-hidden">
        <CardHeader title="Lead sources" description="Most leads first. Small grey numbers are conversion: posts to leads, leads to reached, reached to replied." />
        {busy.length ? (
          <Table>
            <THead>
              <tr>
                <TH>Tool</TH>
                <TH className="text-right">Runs</TH>
                <TH className="text-right">Posts</TH>
                <TH className="text-right">Leads</TH>
                <TH className="text-right">Reached</TH>
                <TH className="text-right">Replied</TH>
                <TH className="text-right">Won</TH>
                <TH className="text-right">Credits</TH>
              </tr>
            </THead>
            <tbody>
              {busy.map((r) => (
                <TR key={r.tool}>
                  <TD className="font-medium text-ink">{r.tool}</TD>
                  <Cell n={r.runs} />
                  <Cell n={r.posts} />
                  <Cell n={r.leads} sub={r.posts ? fmtPct(r.postLeads, r.posts) : undefined} strong />
                  <Cell n={r.reached} sub={r.leads ? fmtPct(r.reached, r.leads) : undefined} />
                  <Cell n={r.replied} sub={r.reached ? fmtPct(r.replied, r.reached) : undefined} />
                  <Cell n={r.started} sub={r.calls ? plural(r.calls, "call") : undefined} />
                  <Cell n={r.credits} sub={r.credits && r.leads ? `${per(r.credits / r.leads)} a lead` : undefined} />
                </TR>
              ))}
            </tbody>
          </Table>
        ) : (
          <p className="border-t border-line px-5 py-4 text-[13.5px] text-muted">No tool found anything {when}.</p>
        )}
        {busy.length && quiet("source", busy).length ? (
          <p className="border-t border-line px-5 py-2.5 text-[12.5px] text-muted">Nothing from {list(quiet("source", busy))}.</p>
        ) : null}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Email finders" description="Work emails found for leads we already have." />
        {busyFinders.length ? (
          <Table>
            <THead>
              <tr>
                <TH>Finder</TH>
                <TH className="text-right">Lookups</TH>
                <TH className="text-right">Credits</TH>
                <TH className="text-right">Emails found</TH>
                <TH className="text-right">Credits an email</TH>
              </tr>
            </THead>
            <tbody>
              {busyFinders.map((r) => (
                <TR key={r.tool}>
                  <TD className="font-medium text-ink">{r.tool}</TD>
                  <Cell n={r.runs} />
                  <Cell n={r.credits} />
                  <Cell n={r.emails} strong />
                  <TD className="text-right tabular-nums text-ink-2">{r.credits && r.emails ? per(r.credits / r.emails) : "–"}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        ) : (
          <p className="border-t border-line px-5 py-4 text-[13.5px] text-muted">No email lookups {when}.</p>
        )}
        {busyFinders.length && quiet("email", busyFinders).length ? (
          <p className="border-t border-line px-5 py-2.5 text-[12.5px] text-muted">Not used: {list(quiet("email", busyFinders))}.</p>
        ) : null}
      </Card>

      <div className="xl:hidden">{runs}</div>
    </div>
  );
}

/** A count, with an optional small rate line under it; "–" when the tool doesn't report it. */
function Cell({ n, sub, strong = false }: { n: number | null; sub?: string; strong?: boolean }) {
  return (
    <TD className="px-2 text-right tabular-nums">
      <span className={clsx(n === null ? "text-muted" : strong && n > 0 ? "font-semibold text-ink" : n ? "text-ink" : "text-muted")}>{n === null ? "–" : num(n)}</span>
      {sub ? <span className="block text-[11.5px] leading-tight whitespace-nowrap text-muted">{sub}</span> : null}
    </TD>
  );
}

/** One line on what stands out: the most leads, the best post-to-lead rate, the most reached. */
function Highlights({ rows }: { rows: ToolRow[] }) {
  const bits: ReactNode[] = [];
  const top = [...rows].sort((a, b) => b.leads - a.leads)[0];
  if (top?.leads) bits.push(<span key="top">Most leads: <b className="font-semibold text-ink">{top.tool}</b> ({fmtNum(top.leads)})</span>);
  const rated = rows.filter((r) => (r.posts ?? 0) >= 5).sort((a, b) => b.postLeads / (b.posts ?? 1) - a.postLeads / (a.posts ?? 1))[0];
  if (rated?.postLeads && rated.posts)
    bits.push(
      <span key="rate">
        Best post-to-lead rate: <b className="font-semibold text-ink">{rated.tool}</b> ({fmtNum(rated.postLeads)} of {fmtNum(rated.posts)}, {fmtPct(rated.postLeads, rated.posts)})
      </span>,
    );
  const reach = [...rows].sort((a, b) => b.reached - a.reached || b.replied - a.replied)[0];
  if (reach?.reached) bits.push(<span key="reach">Most reached out: <b className="font-semibold text-ink">{reach.tool}</b> ({fmtNum(reach.reached)})</span>);
  if (!bits.length) return null;
  return <p className="flex flex-wrap gap-x-5 gap-y-1 rounded-[12px] bg-cream/70 px-4 py-2.5 text-[13.5px] text-ink-2">{bits}</p>;
}

const BRIEF_WORDS: Record<Brief, string> = { in: "Came in", missed: "Didn't arrive", waiting: "Not in yet", off: "Sunday off", none: "Not running yet" };

function RunsCard({
  runs,
  label,
  founder,
  leadRun,
  monthBriefs,
  date,
}: {
  runs: DayRuns;
  /** The day (or month) these runs belong to. */
  label: string;
  founder: Brief | null;
  leadRun: Brief | null;
  monthBriefs: { founder: { in: number; due: number }; leads: { in: number; due: number } } | null;
  date: string | null;
}) {
  const at = (iso: string | null) => (iso ? timeFmt.format(new Date(iso)) : "");
  const briefLine = (state: Brief | null, iso: string | null, counts?: { in: number; due: number }) =>
    counts
      ? { text: counts.due ? `${fmtNum(counts.in)} of ${plural(counts.due, "day")}` : "Not running yet", tone: counts.in < counts.due ? "bad" : counts.due ? "ok" : "idle" }
      : { text: state === "in" ? `Came in at ${at(iso)}` : BRIEF_WORDS[state ?? "none"], tone: state === "in" ? "ok" : state === "missed" ? "bad" : "idle" };

  const items: { label: string; sub: string; text: string; tone: string }[] = [
    { label: "Founder brief", sub: "Every morning", ...briefLine(founder, runs.founderBrief, monthBriefs?.founder) },
    { label: "Lead run", sub: "Every morning, Monday to Saturday", ...briefLine(leadRun, runs.leadRun, monthBriefs?.leads) },
    {
      label: "Hourly post check",
      sub: "Reads SnitchFeed and checks every new post, 7 am to 11 pm",
      text: runs.hourly ? `${plural(runs.hourly, "run")}${runs.hourlyFailed ? `, ${fmtNum(runs.hourlyFailed)} failed` : ", all ok"}` : "No runs",
      tone: runs.hourlyFailed ? "bad" : runs.hourly ? "ok" : "idle",
    },
    {
      label: "Alerts and imports",
      sub: "F5Bot, AyeWatch and Google Alerts posts, and leads from the lead run",
      text: runs.imports ? `${plural(runs.imports, "batch", "batches")}${runs.importsFailed ? `, ${fmtNum(runs.importsFailed)} failed` : ""}` : "None",
      tone: runs.importsFailed ? "bad" : runs.imports ? "ok" : "idle",
    },
    {
      label: "Claude's post checks",
      sub: "Each post read, plus reply drafts",
      text: runs.claudeCalls ? `${plural(runs.claudeCalls, "check")}, $${runs.claudeUsd.toFixed(2)}` : "None",
      tone: "idle",
    },
    {
      label: "Reach-outs",
      sub: "Emails sent and DMs marked done",
      text: `${plural(runs.emailsSent, "email")}, ${plural(runs.dmsDone, "DM")}`,
      tone: "idle",
    },
  ];

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="How the runs went"
        description={label}
        actions={
          date && (runs.founderBrief || runs.leadRun) ? (
            <Link href={`/brief/${date}`} className="text-[13px] font-medium text-brand-text hover:underline">
              Open this day&apos;s brief
            </Link>
          ) : null
        }
      />
      <ul className="divide-y divide-line/70 border-t border-line">
        {items.map((it) => (
          <li key={it.label} className="flex items-center justify-between gap-3 px-5 py-2.5">
            <span className="min-w-0">
              <span className="block text-[14px] font-medium text-ink">{it.label}</span>
              <span className="block text-[12.5px] text-muted">{it.sub}</span>
            </span>
            <span
              className={clsx(
                "shrink-0 text-right text-[13.5px] font-medium tabular-nums",
                it.tone === "ok" ? "text-[#1d7a51]" : it.tone === "bad" ? "text-bad" : "text-ink-2",
              )}
            >
              {it.text}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** "A", "A and B", "A, B and C" */
function list(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
