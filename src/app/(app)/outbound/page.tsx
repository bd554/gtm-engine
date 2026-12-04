import Link from "next/link";
import clsx from "clsx";
import { and, eq, isNotNull, lte, notInArray, sql } from "drizzle-orm";
import { ChevronRight } from "lucide-react";
import { getDb, schema } from "@/db";
import { can, requirePermission } from "@/lib/auth";
import { teammates } from "@/lib/people";
import { fmtDate, todayIST } from "@/lib/dates";
import { fmtNum, fmtPct } from "@/lib/format";
import { breakdown, funnelFromFacts, leadFacts, parsePeriod, PERIODS, postsChecked, rangeStart, reachOutsByPerson, type BreakdownRow, type PersonReach } from "@/lib/funnel";
import { dmsWaitingCount } from "@/lib/reach-out";
import { Avatar, ButtonLink, Card, CardHeader, EmptyState, PageHeader, Segmented, Table, TD, TH, THead, TR } from "@/components/ui";
import { noFollowUpStatuses } from "@/components/leads/side";
import { userNames, who, type Names } from "@/components/outbound/people";
import { ShowMoreRows } from "@/components/outbound/show-more-rows";
import { Toolbar } from "@/components/outbound/toolbar";

export const metadata = { title: "Outbound" };

const PERIOD_WORDS = { week: "this week", month: "this month", all: "so far" } as const;

export default async function OutboundPage({ searchParams }: PageProps<"/outbound">) {
  const user = await requirePermission("leads.view");
  const canReach = can(user, "outbox.view");
  const sp = await searchParams;
  const period = parsePeriod(Array.isArray(sp.period) ? sp.period[0] : sp.period);
  const since = rangeStart(period);
  const today = todayIST();

  let team: { email: string }[] = [];
  let facts: Awaited<ReturnType<typeof leadFacts>> = [];
  let posts: Awaited<ReturnType<typeof postsChecked>> = { checked: 0, leads: 0 };
  let people: Awaited<ReturnType<typeof reachOutsByPerson>> = [];
  let names: Awaited<ReturnType<typeof userNames>> = new Map();
  let teamEmails: string[] = [];
  let due = 0;
  let drafts = 0;
  let dms = 0;

  try {
    const db = await getDb();
    const L = schema.leads;
    const [teamResult, factsResult, postsResult, peopleResult, namesResult, teamEmailsResult, dueResult, draftsResult, dmsResult] = await Promise.all([
      teammates(),
      leadFacts({ side: "client", since }),
      postsChecked(since),
      reachOutsByPerson(since),
      userNames(),
      db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.active, true)),
      db
        .select({ due: sql<number>`count(*)::int` })
        .from(L)
        .where(and(eq(L.side, "client"), eq(L.archived, false), isNotNull(L.nextDate), lte(L.nextDate, today), notInArray(L.status, noFollowUpStatuses("client")))),
      db.select({ drafts: sql<number>`count(*)::int` }).from(schema.outbox).where(eq(schema.outbox.status, "Drafted")),
      dmsWaitingCount(),
    ]);

    team = teamResult;
    facts = factsResult;
    posts = postsResult;
    people = peopleResult;
    names = namesResult;
    teamEmails = team.map((t) => t.email.toLowerCase());
    due = dueResult[0]?.due ?? 0;
    drafts = draftsResult[0]?.drafts ?? 0;
    dms = dmsResult;
  } catch (error) {
    console.error("OutboundPage database error:", error);
  }

  const report = funnelFromFacts("client", facts);
  const at = (status: string) => report.stages.find((s) => s.status === status)?.count ?? 0;
  const leads = report.total;
  /** "35% reached out", or a dash while there is nothing to compare with. */
  const moved = (n: number, of: number, words: string) => (of ? `${fmtPct(n, of)} ${words}` : "–");
  const steps = [
    {
      label: "Posts checked",
      n: posts.checked,
      next: moved(posts.leads, posts.checked, "became leads"),
      title: `${fmtNum(posts.leads)} of ${fmtNum(posts.checked)} posts became leads. Leads also come from other sources.`,
    },
    { label: "Leads found", n: leads, next: moved(at("Contacted"), leads, "reached out") },
    { label: "Reached out", n: at("Contacted"), next: moved(at("Replied"), at("Contacted"), "replied") },
    { label: "Replied", n: at("Replied"), next: moved(at("Call booked"), at("Replied"), "got on a call") },
    { label: "Calls", n: at("Call booked"), next: moved(at("Won"), at("Call booked"), "won") },
    { label: "Won", n: at("Won"), next: moved(at("Won"), leads, "of all leads") },
  ];
  const sources = breakdown(facts, "source").sort((a, b) => b.leads - a.leads || a.key.localeCompare(b.key));
  const words = PERIOD_WORDS[period];
  const funnelLine =
    period === "all"
      ? "Every client lead so far. Each step counts the leads that got at least that far."
      : `Client leads added since ${period === "week" ? "Monday, " : ""}${fmtDate(since)}. Each step counts the leads that got at least that far.`;

  const todo = [
    { label: "Follow-ups due", sub: "Next date today or earlier", n: due, href: "/leads?due=1", show: true },
    { label: "Email drafts waiting", sub: "Review and press Send", n: drafts, href: "/reach-out", show: canReach },
    { label: "DMs and replies waiting", sub: "Copy, send by hand, press Done", n: dms, href: "/reach-out?tab=dms", show: canReach },
  ].filter((t) => t.show);

  return (
    <>
      <PageHeader title="Outbound" description="How client leads move from a post to a won deal, and what to do next. Archived leads are left out." />
      <Toolbar
        switcher={
          <Segmented items={PERIODS.map((p) => ({ key: p.key, label: p.label, href: p.key === "week" ? "/outbound" : `/outbound?period=${p.key}` }))} active={period} label="Period" />
        }
      />

      <Card className="mb-4">
        <CardHeader title={period === "all" ? "How far every lead got" : `How far ${words}'s leads got`} description={funnelLine} />
        {/* Phone: three small steps a row, so the whole funnel fits on one screen. */}
        <ol className="grid grid-cols-3 border-t border-line lg:grid-cols-6">
          {steps.map((s, i) => (
            <li key={s.label} className={clsx("relative px-3 py-3 sm:px-5 sm:py-4", i > 0 && "lg:border-l lg:border-line")} title={s.title}>
              {i > 0 ? (
                <span aria-hidden className="absolute top-1/2 -left-[9px] hidden -translate-y-1/2 rounded-full bg-paper text-muted lg:block">
                  <ChevronRight size={18} />
                </span>
              ) : null}
              <p className="truncate text-[12px] font-medium text-muted sm:text-[13px]">{s.label}</p>
              <p className={clsx("mt-1 font-display text-[24px] leading-none font-semibold tabular-nums tracking-[-0.02em] sm:text-[30px]", i === steps.length - 1 ? "text-brand-text" : "text-ink")}>
                {fmtNum(s.n)}
              </p>
              {s.next && s.next !== "–" ? <p className="mt-1.5 text-[12px] text-muted sm:mt-2 sm:text-[12.5px]">{s.next}</p> : null}
            </li>
          ))}
        </ol>
      </Card>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <CardHeader
            title="Where leads come from"
            description={`Leads found ${words}, by source, and how far they got.`}
            actions={
              <ButtonLink href="/outbound/calendar" variant="outline" size="sm">
                Day by day
              </ButtonLink>
            }
          />
          <SourceTable rows={sources} />
        </Card>

        <div className="space-y-4">
          <Card className="overflow-hidden">
            <CardHeader title="To do now" />
            <ul className="divide-y divide-line/70 border-t border-line">
              {todo.map((t) => (
                <li key={t.label}>
                  <Link href={t.href} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-cream/50">
                    <span className="min-w-0">
                      <span className="block text-[14px] font-medium text-ink">{t.label}</span>
                      <span className="block text-[12.5px] text-muted">{t.sub}</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className={clsx("font-display text-[22px] font-semibold tabular-nums", t.n ? "text-ink" : "text-muted")}>{fmtNum(t.n)}</span>
                      <ChevronRight size={16} className="text-muted" aria-hidden />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          <TeamCard people={people} team={team.map((t) => t.email.toLowerCase())} names={names} me={user.email} words={words} />
        </div>
      </div>
    </>
  );
}

function SourceTable({ rows }: { rows: BreakdownRow[] }) {
  if (!rows.length) return <EmptyState title="No leads in this period">Pick a longer period above.</EmptyState>;
  return (
    <Table>
      <THead>
        <tr>
          <TH>Source</TH>
          <TH className="text-right">Leads</TH>
          <TH className="text-right">Reached</TH>
          <TH className="hidden text-right sm:table-cell">Replied</TH>
          <TH className="text-right">Won</TH>
        </tr>
      </THead>
      <tbody>
        <ShowMoreRows initial={7} cols={5} noun="more sources">
          {rows.map((r) => (
            <TR key={r.key || "(none)"}>
              <TD className="font-medium text-ink">{r.key || <span className="font-normal text-muted">Not set</span>}</TD>
              <TD className="text-right tabular-nums">{fmtNum(r.leads)}</TD>
              <TD className="text-right tabular-nums" title={`${fmtPct(r.contacted, r.leads)} of leads`}>
                {fmtNum(r.contacted)}
              </TD>
              <TD className="hidden text-right tabular-nums sm:table-cell" title={`${fmtPct(r.replied, r.contacted)} of those reached`}>
                {fmtNum(r.replied)}
              </TD>
              <TD className={clsx("text-right tabular-nums", r.won ? "font-semibold text-ink" : "")}>{fmtNum(r.won)}</TD>
            </TR>
          ))}
        </ShowMoreRows>
      </tbody>
    </Table>
  );
}

/**
 * Who did the reaching out in this period: emails each person sent, and DMs
 * they marked done. Teammates with none are named on one quiet line.
 */
function TeamCard({ people, team, names, me, words }: { people: PersonReach[]; team: string[]; names: Names; me: string; words: string }) {
  const active = people.filter((p) => p.emails + p.byHand > 0).sort((a, b) => b.emails + b.byHand - (a.emails + a.byHand) || a.actor.localeCompare(b.actor));
  const nameOf = (actor: string) => who(actor, names);
  const clash = (actor: string) => active.some((p) => p.actor !== actor && nameOf(p.actor) === nameOf(actor));
  const label = (actor: string) => `${nameOf(actor)}${clash(actor) ? ` (${actor.split("@")[1] ?? actor})` : ""}${actor === me.toLowerCase() ? " (you)" : ""}`;
  const shown = new Set(active.map((p) => nameOf(p.actor)));
  const idle = [...new Set(team.filter((t) => !active.some((p) => p.actor === t)).map(nameOf))].filter((n) => !shown.has(n));
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Who reached out" description={`Emails sent and DMs marked done ${words}, by person.`} />
      <ul className="divide-y divide-line/70 border-t border-line">
        {active.map((p) => (
          <li key={p.actor} className="flex items-center gap-3 px-5 py-3">
            <Avatar name={nameOf(p.actor)} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium text-ink">{label(p.actor)}</span>
              <span className="block text-[12.5px] text-muted">
                {fmtNum(p.emails)} {p.emails === 1 ? "email" : "emails"}, {fmtNum(p.byHand)} by hand
              </span>
            </span>
            <span className="font-display text-[22px] font-semibold tabular-nums text-ink">{fmtNum(p.emails + p.byHand)}</span>
          </li>
        ))}
        <li className="px-5 py-3 text-[13px] text-muted">
          {active.length
            ? idle.length
              ? `No reach-outs ${words} from ${listNames(idle)}.`
              : "Everyone has reached out."
            : `No emails sent or DMs marked done ${words} yet.`}
        </li>
      </ul>
    </Card>
  );
}

/** "Priya", "Priya and Sam", "Alex, Priya and Sam" */
function listNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
