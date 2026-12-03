import Link from "next/link";
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, lte, ne, notInArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { business } from "@/config/business";
import { can, requirePermission, AUTH_ENABLED } from "@/lib/auth";
import { readBrief } from "@/lib/brief-types";
import { TZ, addDays, fmtDate, fmtLongDate, fmtTime, istDayStart, parseYmd, todayIST } from "@/lib/dates";
import { fmtNum } from "@/lib/format";
import { dmsWaitingCount } from "@/lib/reach-out";
import { CLIENT_FUNNEL, FREELANCER_FUNNEL, OUT_OF_FUNNEL, isWon } from "@/lib/vocab";
import { recentActivity } from "@/lib/activity";
import { weeklyReviewDone } from "@/lib/intake";
import { COMPANY_OWNER, PLATFORM_SHORT, ownerKeyFor, ownerLabel } from "@/lib/owners";
import { teammates } from "@/lib/people";
import { Avatar, Card, CardBody, CardHeader, Notice, PageHeader, Stat, StatGrid } from "@/components/ui";
import { ActivityList } from "@/components/team/activity-list";
import { AutoRefresh } from "@/components/brief/auto-refresh";
import { BriefTop, BriefView } from "@/components/brief/brief-view";
import { firstName } from "@/components/brief/keys";
import { liveStatusFor } from "@/components/brief/live";
import { partsMessage, partsState } from "@/components/brief/parts";

export const metadata = { title: "Today" };

/** Statuses that need no follow-up: Parked, Lost, and won (or beyond). */
const DONE_STATUSES = [
  ...OUT_OF_FUNNEL,
  ...CLIENT_FUNNEL.filter((s) => isWon("client", s)),
  ...FREELANCER_FUNNEL.filter((s) => isWon("freelancer", s)),
];

function istHour(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(now));
}

function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  return "Good evening";
}

type DueItem = { key: string; title: string; detail: string; when: string; late: boolean; href: string; owner?: string };

export default async function TodayPage() {
  const user = await requirePermission("brief.view");
  const now = new Date();
  const hour = istHour(now);
  const today = todayIST();
  const isSunday = parseYmd(today).getUTCDay() === 0;
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const dayStart = istDayStart(today);
  const dayEnd = istDayStart(addDays(today, 1));

  const canLeads = can(user, "leads.view");
  const canOutbox = can(user, "outbox.view");
  const canInbound = can(user, "inbound.view");

  let briefRow: typeof schema.briefs.$inferSelect | undefined;
  let latestRow: { date: string } | undefined;
  let newLeads = { n: 0 };
  let drafts = { n: 0 };
  let dms = 0;
  let followUps = { n: 0 };
  let dueLeads: any[] = [];
  let todaysPosts: Array<{ id: number; hook: string; at: Date | null; platform: string; owner: string }> = [];
  let activity: any[] = [];
  let reviewDone: boolean = true;
  let team = await teammates();

  if (AUTH_ENABLED) {
    try {
      const db = await getDb();
      const n = sql<number>`count(*)::int`;
      const zero = Promise.resolve([{ n: 0 }]);
      const myOwners = [ownerKeyFor(user), COMPANY_OWNER];
      const dueWhere = and(
        eq(schema.leads.side, "client"),
        eq(schema.leads.archived, false),
        isNotNull(schema.leads.nextDate),
        lte(schema.leads.nextDate, today),
        notInArray(schema.leads.status, DONE_STATUSES),
      );
      const postsWhere = and(
        gte(schema.posts.scheduledFor, dayStart),
        lt(schema.posts.scheduledFor, dayEnd),
        ne(schema.posts.status, "Posted"),
        inArray(schema.socialAccounts.owner, myOwners),
      );

      const results = await Promise.all([
        db.query.briefs.findFirst({ where: eq(schema.briefs.date, today) }),
        db.query.briefs.findFirst({ where: lt(schema.briefs.date, today), orderBy: desc(schema.briefs.date), columns: { date: true } }),
        canLeads
          ? db.select({ n }).from(schema.leads).where(and(eq(schema.leads.side, "client"), eq(schema.leads.archived, false), gte(schema.leads.createdAt, since)))
          : zero,
        canOutbox ? db.select({ n }).from(schema.outbox).where(eq(schema.outbox.status, "Drafted")) : zero,
        canOutbox ? dmsWaitingCount() : Promise.resolve(0),
        canLeads ? db.select({ n }).from(schema.leads).where(dueWhere) : zero,
        canLeads
          ? db.select({ id: schema.leads.id, name: schema.leads.name, company: schema.leads.company, nextStep: schema.leads.nextStep, nextDate: schema.leads.nextDate, ownerUserId: schema.leads.ownerUserId })
              .from(schema.leads)
              .where(dueWhere)
              .orderBy(asc(schema.leads.nextDate), desc(schema.leads.score))
              .limit(5)
          : [],
        canInbound
          ? db
              .select({ id: schema.posts.id, hook: schema.posts.hook, at: schema.posts.scheduledFor, platform: schema.socialAccounts.platform, owner: schema.socialAccounts.owner })
              .from(schema.posts)
              .innerJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.posts.accountId))
              .where(postsWhere)
              .orderBy(asc(schema.posts.scheduledFor))
              .limit(5)
          : [],
        canLeads || canInbound ? recentActivity({ limit: 10, team }) : [],
        canInbound && isSunday ? weeklyReviewDone(today) : true,
      ]);

      briefRow = results[0];
      latestRow = results[1];
      [newLeads] = results[2];
      [drafts] = results[3];
      dms = results[4];
      [followUps] = results[5];
      dueLeads = results[6] as any;
      todaysPosts = results[7];
      activity = results[8];
      reviewDone = results[9];
    } catch (error) {
      console.error("TodayPage database error:", error);
      // Safe defaults already set above
    }
  } else {
    // Auth disabled mode - return safe defaults without database queries
    team = await teammates();
  }

  const brief = briefRow ? readBrief(briefRow.content) : null;
  const live = brief ? await liveStatusFor(brief) : undefined;
  const state = briefRow ? partsState(briefRow.content) : null;
  const headline = brief?.headline || briefRow?.summary || "";
  const summary = briefRow?.summary && briefRow.summary !== headline ? briefRow.summary : "";
  // A half is still due: refresh by itself through the morning so it shows up when it lands.
  const waiting = !isSunday && hour < 12 && (!briefRow || state === "founder" || state === "leads");
  const late = !isSunday && hour >= 10;
  // After 10 am a missing half isn't coming: say it didn't arrive.
  const halfMessage = state ? partsMessage(state, !late) : "";

  const stats = [
    canLeads && { label: "New leads", value: newLeads.n, sub: "in the last 24 hours", href: "/leads" },
    canOutbox && { label: "To reach out", value: drafts.n + dms, sub: `${fmtNum(drafts.n)} emails, ${fmtNum(dms)} DMs`, href: "/reach-out" },
    canLeads && { label: "Follow-ups due", value: followUps.n, sub: "today or earlier", href: "/leads?show=due" },
    canInbound && { label: "Posts today", value: todaysPosts.length, sub: "planned, not posted yet", href: "/content" },
  ].filter((s): s is { label: string; value: number; sub: string; href: string } => Boolean(s));

  const due: DueItem[] = [
    ...(!reviewDone
      ? [{ key: "review", title: "Weekly content review", detail: "Drop this week's analytics screenshots or exports (XLSX, CSV, PDF) on the Inbound dashboard.", when: "11 pm", late: false, href: "/inbound" }]
      : []),
    ...todaysPosts.map((p) => ({
      key: `p${p.id}`,
      title: p.hook,
      detail: `Post on ${p.owner === COMPANY_OWNER ? `${business.company.name}'s` : `${ownerLabel(p.owner)}'s`} ${PLATFORM_SHORT[p.platform] ?? p.platform}`,
      when: p.at ? fmtTime(p.at) : "Today",
      late: false,
      href: `/content?post=${p.id}`,
    })),
    ...dueLeads.map((l) => ({
      key: `l${l.id}`,
      title: l.name && l.company ? `${l.name}, ${l.company}` : l.name || l.company || "Unnamed lead",
      detail: l.nextStep || "Follow up",
      when: l.nextDate === today ? "Today" : fmtDate(l.nextDate),
      late: Boolean(l.nextDate && l.nextDate < today),
      href: `/leads/${l.id}`,
      owner: team.find((t) => t.id === l.ownerUserId)?.first,
    })),
  ];
  const moreDue = Math.max(0, followUps.n - dueLeads.length);

  let arrived = "";
  if (briefRow) {
    const updated = briefRow.updatedAt.getTime() - briefRow.createdAt.getTime() > 60_000;
    arrived = `Arrived ${fmtTime(briefRow.createdAt)}${updated ? `, updated ${fmtTime(briefRow.updatedAt)}` : ""}`;
  }

  return (
    <div>
      {waiting ? <AutoRefresh /> : null}
      <PageHeader title={`${greeting(hour)}, ${firstName(user.name, user.email)}`} description={fmtLongDate(today)} />

      {stats.length ? (
        <div className="mb-5">
          <StatGrid cols={stats.length >= 4 ? 4 : stats.length === 3 ? 3 : 2}>
            {stats.map((s) => (
              <Stat key={s.label} label={s.label} value={fmtNum(s.value)} sub={s.sub} href={s.href} emphasis={s.value > 0 && s.label === "Follow-ups due"} />
            ))}
          </StatGrid>
        </div>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {!briefRow ? (
            <Notice
              tone={late ? "warn" : "info"}
              title={isSunday ? "No brief on Sundays." : late ? "Today's brief didn't arrive." : "Today's brief hasn't landed yet."}
            >
              {isSunday
                ? null
                : late
                  ? "Check that the scheduled morning runs (founder brief and lead run) ran. "
                  : "The founder half lands after the morning founder brief, the lead half after the daily lead run. This page updates by itself. "}
              {latestRow ? (
                <Link href={`/brief/${latestRow.date}`} className="font-medium whitespace-nowrap text-brand-text hover:underline">
                  Read the last brief ({fmtDate(latestRow.date)})
                </Link>
              ) : null}
            </Notice>
          ) : halfMessage ? (
            <Notice>{halfMessage}</Notice>
          ) : null}

          {canLeads || canInbound ? (
            <Card>
              <CardHeader title="Due today" description={due.length ? "Follow-ups and posts, oldest first." : undefined} />
              <CardBody className="pt-0">
                {due.length ? (
                  <ul className="divide-y divide-line/70">
                    {due.map((d) => (
                      <li key={d.key}>
                        <Link href={d.href} className="-mx-2 flex items-center gap-3 rounded-[10px] px-2 py-2.5 hover:bg-cream-deep/60">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-semibold text-ink">{d.title}</p>
                            <p className="truncate text-[13px] text-muted">{d.detail}</p>
                          </div>
                          {d.owner ? <Avatar name={d.owner} size="sm" title={`${d.owner} is on it`} /> : null}
                          <span className={d.late ? "shrink-0 text-[13px] font-medium text-bad" : "shrink-0 text-[13px] text-ink-2"}>
                            {d.late ? `${d.when} · overdue` : d.when}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[13.5px] text-muted">Nothing due. New leads and drafts are in Reach out.</p>
                )}
                {moreDue ? (
                  <Link href="/leads?show=due" className="mt-2 inline-block text-[13px] font-medium text-brand-text hover:underline">
                    {moreDue} more follow-up{moreDue === 1 ? "" : "s"} due
                  </Link>
                ) : null}
              </CardBody>
            </Card>
          ) : null}

          {brief ? (
            <>
              <BriefTop headline={headline} summary={summary} meta={arrived} />
              <BriefView content={brief} date={today} today={today} live={live} />
            </>
          ) : null}
        </div>

        {canLeads || canInbound ? (
          <Card className="lg:sticky lg:top-6">
            <CardHeader title="Team activity" description="Who did what in the last 7 days." />
            <CardBody className="pt-0">
              <ActivityList items={activity} now={now} />
            </CardBody>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
