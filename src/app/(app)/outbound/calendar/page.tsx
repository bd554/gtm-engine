import { requirePermission } from "@/lib/auth";
import { TZ, addDays, isYmd, parseYmd, todayIST, weekStart } from "@/lib/dates";
import { sumDays, toolCalendar, type CalendarData } from "@/lib/tool-calendar";
import { PageHeader } from "@/components/ui";
import { one } from "@/components/brief/text";
import { ToolCalendar } from "@/components/outbound/tool-calendar";

export const metadata = { title: "Tool calendar" };

const monthFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });

/** The first day of the month `by` months away from `first`. */
function shiftMonth(first: string, by: number): string {
  const d = parseYmd(first);
  d.setUTCMonth(d.getUTCMonth() + by, 1);
  return d.toISOString().slice(0, 10);
}

/** The hour of day in the team's time zone (0-23). */
function istHour(): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date()));
}

/**
 * Tool calendar: a month of days, and for the day you click, every outbound
 * tool with its runs, posts, leads and how far those leads got, plus how the
 * day's briefs and hourly runs went. Clicking a day is instant: the whole
 * month is loaded at once and the day is picked in the browser.
 */
export default async function ToolCalendarPage({ searchParams }: PageProps<"/outbound/calendar">) {
  await requirePermission("leads.view");
  const sp = await searchParams;
  const today = todayIST();
  const asked = one(sp.month);
  const month = /^(20[2-9]\d)-(0[1-9]|1[0-2])$/.test(asked) ? asked : today.slice(0, 7);
  const first = `${month}-01`;
  const last = addDays(shiftMonth(first, 1), -1);
  const gridStart = weekStart(first);
  const gridEnd = addDays(weekStart(last), 6);
  // Future days have nothing to count.
  const until = gridEnd < today ? gridEnd : today;

  let data: CalendarData = { days: [], tools: [], firstFounderBrief: null, firstLeadRun: null };
  try {
    data = gridStart <= today ? await toolCalendar(gridStart, until) : data;
  } catch (error) {
    console.error("ToolCalendarPage database error:", error);
  }
  const inMonth = data.days.filter((d) => d.date >= first && d.date <= last);
  const total = sumDays(inMonth);

  const day = one(sp.day);
  const initial =
    day === "month" ? "month" : isYmd(day) && day >= gridStart && day <= until ? day : today >= first && today <= last ? today : "month";

  return (
    <div>
      <PageHeader
        title="Tool calendar"
        description="Each day's client leads by outbound tool, and how far they got. Click a day to see every tool, its runs and how the briefs ran."
      />
      <ToolCalendar
        key={month}
        month={month}
        monthName={monthFmt.format(parseYmd(first))}
        first={first}
        last={last}
        gridStart={gridStart}
        gridEnd={gridEnd}
        today={today}
        hourIST={istHour()}
        prevMonth={shiftMonth(first, -1).slice(0, 7)}
        nextMonth={shiftMonth(first, 1).slice(0, 7)}
        days={data.days}
        total={total}
        tools={data.tools}
        firstFounderBrief={data.firstFounderBrief}
        firstLeadRun={data.firstLeadRun}
        initial={initial}
      />
    </div>
  );
}
