import { notFound } from "next/navigation";
import { asc, desc, eq, gt, lt } from "drizzle-orm";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { readBrief } from "@/lib/brief-types";
import { TZ, daysBetween, fmtDate, fmtDateTime, fmtLongDate, fmtTime, isYmd, parseYmd, toYmd, todayIST } from "@/lib/dates";
import { ButtonLink, Card, EmptyState, Notice, PageHeader } from "@/components/ui";
import { AutoRefresh } from "@/components/brief/auto-refresh";
import { BRIEF_COLUMN, BriefTop, BriefView } from "@/components/brief/brief-view";
import { liveStatusFor } from "@/components/brief/live";
import { partsMessage, partsState } from "@/components/brief/parts";

export async function generateMetadata({ params }: PageProps<"/brief/[date]">) {
  const { date } = await params;
  return { title: isYmd(date) ? `Brief, ${fmtDate(date)}` : "Brief" };
}

/** The hour of day in the team's time zone (0-23). */
function istHour(): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date()));
}

/** The one plain line under the date: "Today's brief", "Yesterday's brief", "8 days ago", "In 2 days". */
function relative(date: string, today: string): string {
  const d = daysBetween(date, today);
  if (d === 0) return "Today's brief";
  if (d === 1) return "Yesterday's brief";
  if (d === -1) return "Tomorrow";
  return d > 1 ? `${d} days ago` : `In ${-d} days`;
}

/** One day's brief: everything that day brought (to-dos, people, videos, news and the lesson). */
export default async function BriefDay({ params }: PageProps<"/brief/[date]">) {
  await requirePermission("brief.view");
  const { date } = await params;
  if (!isYmd(date)) notFound();
  const today = todayIST();

  let row: typeof schema.briefs.$inferSelect | undefined;
  let prev: { date: string } | undefined;
  let next: { date: string } | undefined;

  try {
    const db = await getDb();
    const results = await Promise.all([
      db.query.briefs.findFirst({ where: eq(schema.briefs.date, date) }),
      db.select({ date: schema.briefs.date }).from(schema.briefs).where(lt(schema.briefs.date, date)).orderBy(desc(schema.briefs.date)).limit(1),
      db.select({ date: schema.briefs.date }).from(schema.briefs).where(gt(schema.briefs.date, date)).orderBy(asc(schema.briefs.date)).limit(1),
    ]);
    row = results[0];
    prev = results[1][0];
    next = results[2][0];
  } catch (error) {
    console.error("BriefDayPage database error:", error);
  }

  const year = date.slice(0, 4) !== today.slice(0, 4) ? ` ${date.slice(0, 4)}` : "";
  const nav = (
    <>
      {prev ? (
        <ButtonLink href={`/brief/${prev.date}`} variant="outline" size="sm" aria-label={`Previous brief, ${fmtDate(prev.date)}`}>
          <ChevronLeft size={15} aria-hidden /> {fmtDate(prev.date)}
        </ButtonLink>
      ) : null}
      <ButtonLink href={`/brief?month=${date.slice(0, 7)}`} variant="outline" size="sm">
        <CalendarDays size={15} aria-hidden /> Calendar
      </ButtonLink>
      {next ? (
        <ButtonLink href={`/brief/${next.date}`} variant="outline" size="sm" aria-label={`Next brief, ${fmtDate(next.date)}`}>
          {fmtDate(next.date)} <ChevronRight size={15} aria-hidden />
        </ButtonLink>
      ) : null}
    </>
  );

  // Today, before 10 am, a missing half is still on its way (as on Today); after that it isn't coming.
  const istHourValue = istHour();
  const stillDue = date === today && istHourValue < 10;

  if (!row) {
    const sunday = parseYmd(date).getUTCDay() === 0;
    const title = sunday
      ? "No brief on Sundays"
      : date > today
        ? "This day hasn't come yet"
        : stillDue
          ? "Today's brief isn't in yet"
          : date === today
            ? "Today's brief didn't arrive"
            : "No brief on this day";
    return (
      <div className={BRIEF_COLUMN}>
        {stillDue && !sunday ? <AutoRefresh /> : null}
        <PageHeader title={`${fmtLongDate(date)}${year}`} description={relative(date, today)} actions={nav} />
        <Card>
          <EmptyState
            title={title}
            action={
              date === today && !sunday ? (
                <ButtonLink href="/" variant="outline" size="sm">
                  Open Today
                </ButtonLink>
              ) : undefined
            }
          >
            {sunday
              ? "Briefs come Monday to Saturday."
              : stillDue
                ? "The founder half lands after the morning founder brief, the lead half after the daily lead run. This page updates by itself."
                : date === today
                  ? "Check that the scheduled morning runs (founder brief and lead run) ran."
                  : "Briefs come Monday to Saturday: the founder half from the morning founder brief, the lead half from the daily lead run."}
          </EmptyState>
        </Card>
      </div>
    );
  }

  const content = readBrief(row.content);
  const live = await liveStatusFor(content);
  const half = partsMessage(partsState(row.content), stillDue);
  const headline = content.headline || row.summary;
  const summary = row.summary && row.summary !== headline ? row.summary : "";
  const sameDay = (d: Date) => toYmd(d) === date;
  const when = (d: Date) => (sameDay(d) ? fmtTime(d) : fmtDateTime(d));
  const updated = row.updatedAt.getTime() - row.createdAt.getTime() > 60_000;
  const meta = `Arrived ${when(row.createdAt)}${updated ? `, updated ${when(row.updatedAt)}` : ""}`;

  return (
    <div className={BRIEF_COLUMN}>
      {half && stillDue ? <AutoRefresh /> : null}
      <PageHeader title={`${fmtLongDate(date)}${year}`} description={relative(date, today)} actions={nav} />
      {half ? <Notice className="mb-5">{half}</Notice> : null}
      <div className="mb-5">
        <BriefTop headline={headline} summary={summary} meta={meta} />
      </div>
      <BriefView content={content} date={date} today={today} live={live} />
    </div>
  );
}
