import Link from "next/link";
import clsx from "clsx";
import type { CSSProperties } from "react";
import { and, asc, gte, lte, sql } from "drizzle-orm";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { readBrief } from "@/lib/brief-types";
import { TZ, addDays, daysBetween, fmtLongDate, parseYmd, todayIST, weekStart } from "@/lib/dates";
import { ButtonLink, Card, PageHeader, SectionTitle } from "@/components/ui";
import { one } from "@/components/brief/text";

export const metadata = { title: "Brief calendar" };

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const monthFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });
const shortMonthFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short" });
const weekdayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short" });

/** "YYYY-MM" → the first day of the next (or previous) month. */
function shiftMonth(first: string, by: number): string {
  const d = parseYmd(first);
  d.setUTCMonth(d.getUTCMonth() + by, 1);
  return d.toISOString().slice(0, 10);
}

type DayBrief = { headline: string; leads: number | null; people: number; videos: number };

/**
 * The brief calendar: a big month view like Google Calendar. Each day shows
 * whether a brief arrived, its headline and what it brought ("2 leads 2 people
 * 1 video"); click a day to read the whole brief (to-dos, people, videos, news
 * and the lesson). On a phone the month's briefs are also listed under the grid.
 */
export default async function BriefCalendar({ searchParams }: PageProps<"/brief">) {
  await requirePermission("brief.view");
  const sp = await searchParams;
  const today = todayIST();
  const asked = one(sp.month);
  const month = /^(20[2-9]\d)-(0[1-9]|1[0-2])$/.test(asked) ? asked : today.slice(0, 7);
  const first = `${month}-01`;
  const last = addDays(shiftMonth(first, 1), -1);
  const gridStart = weekStart(first);
  const gridEnd = addDays(weekStart(last), 6);
  const days = Array.from({ length: daysBetween(gridStart, gridEnd) + 1 }, (_, i) => addDays(gridStart, i));
  const weeks = days.length / 7;

  let rows: { date: string; content: unknown; summary: string }[] = [];
  let firstEver: string | null = null;

  try {
    const db = await getDb();
    const b = schema.briefs;
    const results = await Promise.all([
      db
        .select({ date: b.date, content: b.content, summary: b.summary })
        .from(b)
        .where(and(gte(b.date, gridStart), lte(b.date, gridEnd)))
        .orderBy(asc(b.date)),
      db.select({ firstEver: sql<string | null>`min(${b.date})` }).from(b),
    ]);
    rows = results[0];
    firstEver = results[1][0]?.firstEver ?? null;
  } catch (error) {
    console.error("BriefCalendarPage database error:", error);
  }

  const byDate = new Map<string, DayBrief>();
  for (const r of rows) {
    const c = readBrief(r.content);
    byDate.set(r.date, {
      headline: c.headline || r.summary,
      leads: c.leads ? c.leads.clientsAdded : null,
      people: c.founders.length,
      videos: c.videos.length,
    });
  }
  const inMonth = rows.filter((r) => r.date >= first && r.date <= last).length;
  const inMonthList = [...byDate].filter(([date]) => date >= first && date <= last).reverse();
  const monthName = monthFmt.format(parseYmd(first));
  const late = istHour() >= 10;

  return (
    <div>
      <PageHeader
        title="Brief calendar"
        description={
          inMonth
            ? `${inMonth} ${inMonth === 1 ? "brief" : "briefs"} in ${monthName.split(" ")[0]}. Click a day to read it.`
            : `No briefs in ${monthName.split(" ")[0]}. Briefs come Monday to Saturday.`
        }
      />

      {/* One toolbar row: the month switcher on the left, every control the same height. */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ButtonLink href="/brief" variant="outline" size="md">
          Today
        </ButtonLink>
        <ButtonLink href={`/brief?month=${shiftMonth(first, -1).slice(0, 7)}`} variant="outline" size="md" className="w-10 px-0!" aria-label="Previous month">
          <ChevronLeft size={18} aria-hidden />
        </ButtonLink>
        <ButtonLink href={`/brief?month=${shiftMonth(first, 1).slice(0, 7)}`} variant="outline" size="md" className="w-10 px-0!" aria-label="Next month">
          <ChevronRight size={18} aria-hidden />
        </ButtonLink>
        <h2 className="ml-1 font-display text-[19px] font-semibold tracking-[-0.01em] text-ink">{monthName}</h2>
      </div>

      <Card className="overflow-hidden">
        <div
          className="grid grid-cols-7 [grid-template-rows:min-content_repeat(var(--weeks),minmax(56px,auto))] sm:min-h-[560px] sm:[grid-template-rows:min-content_repeat(var(--weeks),minmax(104px,auto))] lg:min-h-[calc(100vh-206px)]"
          style={{ "--weeks": weeks } as CSSProperties}
        >
          {WEEKDAYS.map((d) => (
            <div key={d} className="border-b border-line bg-cream/50 px-1 py-2 text-center text-[12px] font-medium text-muted sm:px-3.5 sm:text-left">
              {d}
            </div>
          ))}
          {days.map((d, i) => (
            <DayCell
              key={d}
              date={d}
              today={today}
              brief={byDate.get(d)}
              outside={d < first || d > last}
              lastCol={i % 7 === 6}
              lastRow={i >= days.length - 7}
              firstEver={firstEver}
              late={late}
            />
          ))}
        </div>
      </Card>

      {/* On a phone the cells only show a dot, so list the month's briefs under the grid. */}
      {inMonthList.length ? (
        <section className="sm:hidden">
          <SectionTitle>Briefs in {monthName.split(" ")[0]}</SectionTitle>
          <Card>
            <ul className="divide-y divide-line/70">
              {inMonthList.map(([date, d]) => (
                <li key={date}>
                  <Link href={`/brief/${date}`} className="flex items-start gap-3 px-4 py-3 hover:bg-cream/60">
                    <span className="w-12 shrink-0 pt-px text-[12.5px] leading-tight font-semibold text-ink-2">
                      {weekdayFmt.format(parseYmd(date))}
                      <span className="block font-display text-[18px] text-ink tabular-nums">{Number(date.slice(8))}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-[14px] leading-snug font-medium text-ink">{d.headline || "Brief is in"}</span>
                      {countWords(d).length ? <span className="mt-0.5 block text-[12.5px] text-muted">{countWords(d).join(" · ")}</span> : null}
                    </span>
                    <ChevronRight size={16} className="mt-1 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}
    </div>
  );
}

/** The hour of day in the team's time zone (0-23). */
function istHour(): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date()));
}

/** "2 leads", "2 people", "1 video" for whatever the brief brought. */
function countWords(brief: DayBrief): string[] {
  return [
    brief.leads !== null ? `${brief.leads} ${brief.leads === 1 ? "lead" : "leads"}` : "",
    brief.people ? `${brief.people} ${brief.people === 1 ? "person" : "people"}` : "",
    brief.videos ? `${brief.videos} ${brief.videos === 1 ? "video" : "videos"}` : "",
  ].filter(Boolean);
}

function DayCell({
  date,
  today,
  brief,
  outside,
  lastCol,
  lastRow,
  firstEver,
  late,
}: {
  date: string;
  today: string;
  /** After 10 am IST: today's brief isn't coming any more. */
  late: boolean;
  brief: DayBrief | undefined;
  outside: boolean;
  lastCol: boolean;
  lastRow: boolean;
  firstEver: string | null;
}) {
  const isToday = date === today;
  const day = Number(date.slice(8));
  const sunday = parseYmd(date).getUTCDay() === 0;
  // "1 Nov" on wider screens; a phone cell only has room for the number.
  const label =
    day === 1 ? (
      <>
        {day}
        <span className="ml-1 max-sm:hidden">{shortMonthFmt.format(parseYmd(date))}</span>
      </>
    ) : (
      day
    );
  const missed = !brief && !sunday && !outside && date < today && Boolean(firstEver && date >= firstEver);
  const cls = clsx(
    "flex min-w-0 flex-col gap-1 px-1.5 py-1.5 max-sm:items-center sm:px-2",
    !lastCol && "border-r border-line/70",
    !lastRow && "border-b border-line/70",
    outside && "bg-cream/40",
  );

  const number = (
    <span
      className={clsx(
        "inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 sm:self-start text-[13px] font-semibold tabular-nums",
        isToday ? "bg-brand-ui text-white" : outside ? "text-muted/70" : sunday ? "text-muted" : "text-ink",
      )}
    >
      {label}
    </span>
  );

  if (!brief) {
    return (
      <div className={cls}>
        {number}
        {isToday && !sunday ? <p className="text-[12px] text-muted max-sm:hidden">{late ? "Didn't arrive" : "Not in yet"}</p> : null}
        {missed ? <p className="text-[12px] text-muted/80 max-sm:hidden">No brief</p> : null}
      </div>
    );
  }

  const counts = countWords(brief);

  return (
    <Link
      href={`/brief/${date}`}
      className={clsx(cls, "group hover:bg-cream/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-ui")}
      aria-label={`Brief for ${fmtLongDate(date)}${brief.headline ? `: ${brief.headline}` : ""}${counts.length ? `. ${counts.join(", ")}` : ""}`}
    >
      <div className="flex items-center justify-between gap-1 max-sm:flex-col">
        {number}
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-brand-ui sm:hidden" />
      </div>
      {/* The brief as an "event" chip, like Google Calendar: its headline, then what it brought, in words. */}
      <div className="shrink-0 rounded-[8px] border-l-[3px] border-brand-ui bg-brand-soft/70 px-2 py-1 group-hover:bg-brand-soft max-sm:hidden">
        <p className={clsx("line-clamp-2 text-[13px] leading-snug font-medium", outside ? "text-ink-2" : "text-ink")}>{brief.headline || "Brief is in"}</p>
        {counts.length ? (
          <p className="mt-0.5 flex flex-wrap gap-x-2 text-[12px] leading-[1.35] text-ink-2 tabular-nums">
            {counts.map((c) => (
              <span key={c} className="whitespace-nowrap">
                {c}
              </span>
            ))}
          </p>
        ) : null}
      </div>
    </Link>
  );
}
