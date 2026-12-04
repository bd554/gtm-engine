import { actorOf, teammates, type Teammate } from "@/lib/people";
import Link from "next/link";
import { asc, sql } from "drizzle-orm";
import { ArrowRight, Magnet, Plus, Send } from "lucide-react";
import { getDb, schema } from "@/db";
import type { Channel } from "@/db/schema";
import { can, requirePermission } from "@/lib/auth";
import { getSetting } from "@/lib/settings";
import { daysBetween, fmtAgo, fmtDate, todayIST } from "@/lib/dates";
import { fmtNum } from "@/lib/format";
import { isWonFact, leadFacts } from "@/lib/funnel";
import { CHANNEL_STATUSES } from "@/lib/vocab";
import { Card, ChoiceChips, EmptyState, Field, Hint, Input, PageHeader, Segmented, StatusPill, Textarea } from "@/components/ui";
import { ActionModal } from "@/components/admin/action-modal";
import { one } from "@/components/brief/text";
import { addChannel, updateChannel } from "./actions";

export const metadata = { title: "Channels" };

type Dir = "Inbound" | "Outbound";

const DIRS: { key: Dir; slug: string; title: string; line: string; icon: typeof Magnet }[] = [
  { key: "Inbound", slug: "inbound", title: "Inbound", line: "How people find us", icon: Magnet },
  { key: "Outbound", slug: "outbound", title: "Outbound", line: "How we find them", icon: Send },
];

function parseDir(v: string): Dir | null {
  const s = v.toLowerCase();
  return s === "inbound" ? "Inbound" : s === "outbound" ? "Outbound" : null;
}

/** How a channel is doing: leads whose source is the channel's name (any case). */
type Perf = { source: string; month: number; all: number; won: number; last: string | null };

/** "Today", "Yesterday", "4 days ago", else the date. */
function daysAgo(ymd: string, today: string): string {
  const d = daysBetween(ymd, today);
  if (d <= 0) return "Today";
  if (d === 1) return "Yesterday";
  if (d < 14) return `${d} days ago`;
  return fmtDate(ymd);
}

/** One grid for the header and every row, so the columns line up (stacked on phones). */
const ROW = "md:grid md:grid-cols-[minmax(170px,1.2fr)_minmax(200px,1.3fr)_104px_80px_104px_92px_64px] md:items-start md:gap-4";

/**
 * Channels: first an either/or choice (Inbound or Outbound), then that
 * direction's channels and how each is doing. A lead counts for a channel when
 * its source is the channel's name (any case). First-side (client) leads only.
 */
export default async function ChannelsPage({ searchParams }: PageProps<"/channels">) {
  const user = await requirePermission("tools.view");
  const canEdit = can(user, "playbook.edit");
  const canSeeLeads = can(user, "leads.view");
  const sp = await searchParams;
  const dir = parseDir(one(sp.dir) || one(sp.direction));

  const today = todayIST();
  const monthStart = `${today.slice(0, 8)}01`;
  let channels: typeof schema.channels.$inferSelect[] = [];
  let facts: Awaited<ReturnType<typeof leadFacts>> = [];
  let usage: { tool: string; month: number; today: number; last: string | null }[] = [];
  let caps: Record<string, number> = {};
  let team: Teammate[] = [];

  try {
    const db = await getDb();
    team = await teammates();
    const tu = schema.toolUsage;
    const results = await Promise.all([
      db.select().from(schema.channels).orderBy(asc(schema.channels.sortOrder), asc(schema.channels.name)),
      leadFacts({ side: "client" }),
      // Email finders are counted by credits used (tool_usage), not by leads.
      db
        .select({
          tool: tu.tool,
          month: sql<number>`coalesce(sum(${tu.used}) filter (where ${tu.date} >= ${monthStart}::date), 0)`.mapWith(Number),
          today: sql<number>`coalesce(sum(${tu.used}) filter (where ${tu.date} = ${today}::date), 0)`.mapWith(Number),
          last: sql<string | null>`max(${tu.date})::text`,
        })
        .from(tu)
        .groupBy(tu.tool),
      getSetting("tools.dailyCaps"),
    ]);
    channels = results[0];
    facts = results[1];
    usage = results[2];
    caps = results[3] ?? {};
  } catch (error) {
    console.error("ChannelsPage database error:", error);
  }

  const perf = new Map<string, Perf>();
  for (const f of facts) {
    const k = f.source.toLowerCase();
    const row = perf.get(k) ?? { source: f.source, month: 0, all: 0, won: 0, last: null };
    row.all += 1;
    if (f.createdYmd >= monthStart) row.month += 1;
    if (isWonFact(f)) row.won += 1;
    if (!row.last || f.createdYmd > row.last) row.last = f.createdYmd;
    perf.set(k, row);
  }
  const perfFor = (c: Channel): Perf => perf.get(c.name.trim().toLowerCase()) ?? { source: c.name, month: 0, all: 0, won: 0, last: null };
  const of = (d: Dir) => channels.filter((c) => c.direction === d);
  /** Credits an email finder used: its own tool key plus its extras (hunter_verify counts for Hunter). */
  const usageFor = (c: Channel) => {
    const key = c.name.trim().toLowerCase();
    const rows = usage.filter((u) => u.tool === key || u.tool.startsWith(`${key}_`));
    const last = rows.reduce<string | null>((m, u) => (u.last && (!m || u.last > m) ? u.last : m), null);
    return { month: rows.reduce((n, u) => n + u.month, 0), today: rows.reduce((n, u) => n + u.today, 0), last, cap: (caps as Record<string, number>)[key] };
  };

  if (!dir) {
    const known = new Set(channels.map((c) => c.name.trim().toLowerCase()));
    const unmatched = [...perf.entries()]
      .filter(([k, v]) => !known.has(k) && v.month > 0)
      .map(([, v]) => v)
      .sort((a, b) => b.month - a.month);
    const unmatchedLeads = unmatched.reduce((n, u) => n + u.month, 0);

    return (
      <div>
        <PageHeader title="Channels" description="Where our leads come from, and how each channel is doing. Pick a side." />
        <div className="grid max-w-[980px] gap-5 md:grid-cols-2">
          {DIRS.map((d) => {
            const list = of(d.key);
            const active = list.filter((c) => c.status === "Active").length;
            const leads = list.reduce((n, c) => n + perfFor(c).month, 0);
            return (
              <Link
                key={d.key}
                href={`/channels?dir=${d.slug}`}
                className="group flex min-h-[220px] flex-col rounded-[14px] border border-line bg-paper p-6 hover:border-ink focus-visible:outline-2 focus-visible:outline-brand-ui"
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-[12px] bg-brand-soft text-brand">
                  <d.icon size={22} aria-hidden />
                </span>
                <p className="mt-4 font-display text-[24px] leading-tight font-semibold tracking-[-0.015em] text-ink">{d.title}</p>
                <p className="mt-0.5 text-[15px] text-ink-2">{d.line}</p>
                <p className="mt-3 line-clamp-2 text-[13px] text-muted">{list.map((c) => c.name).join(", ") || "No channels yet"}</p>
                <div className="mt-auto flex items-center justify-between gap-3 pt-5">
                  <p className="text-[13.5px] text-ink-2 tabular-nums">
                    <span className="font-semibold text-ink">{fmtNum(leads)}</span> {leads === 1 ? "lead" : "leads"} this month
                    <span className="text-muted"> · </span>
                    {active} of {list.length} active
                  </p>
                  <ArrowRight size={18} className="shrink-0 text-muted group-hover:text-ink" aria-hidden />
                </div>
              </Link>
            );
          })}
        </div>
        {unmatched.length ? (
          <Hint className="mt-4 max-w-[980px]">
            Not counted: {fmtNum(unmatchedLeads)} {unmatchedLeads === 1 ? "lead" : "leads"} this month with a source that isn&apos;t a channel (
            {unmatched.map((u) => `${u.source || "no source"} ${fmtNum(u.month)}`).join(", ")}). Add a channel with that name to count them.
          </Hint>
        ) : null}
      </div>
    );
  }

  const meta = DIRS.find((d) => d.key === dir)!;
  const list = of(dir);
  // Channels that bring leads, then the email finders (their own card: they're counted by credits, not leads).
  const sources = list.filter((c) => c.kind !== "email");
  const finders = list.filter((c) => c.kind === "email");

  const editButton = (c: Channel) =>
    canEdit ? (
      <ActionModal
        label="Edit"
        title={`Edit ${c.name}`}
        description={`Last edited ${fmtAgo(c.updatedAt)}${c.updatedBy ? ` by ${actorOf(c.updatedBy, team).name}` : ""}.`}
        action={updateChannel}
        variant="ghost"
        ariaLabel={`Edit ${c.name}`}
        className="-mr-3 md:mr-0"
      >
        <input type="hidden" name="id" value={c.id} />
        <Field label="Status">
          <ChoiceChips name="status" options={CHANNEL_STATUSES} defaultValue={c.status} />
        </Field>
        <Field label="How it works" htmlFor={`ch-how-${c.id}`}>
          <Textarea id={`ch-how-${c.id}`} name="how" defaultValue={c.how} rows={2} maxLength={300} />
        </Field>
        <Field label="Plan of action" htmlFor={`ch-plan-${c.id}`}>
          <Textarea id={`ch-plan-${c.id}`} name="planOfAction" defaultValue={c.planOfAction} rows={4} maxLength={1000} />
        </Field>
      </ActionModal>
    ) : null;

  /** Name, how it works, plan and status: the first three columns, the same for every row. */
  const rowStart = (c: Channel) => (
    <>
      {/* Channel: name and how it works. On phones the status sits beside the name. */}
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-3">
          <p className="font-semibold text-ink">{c.name}</p>
          <StatusPill status={c.status} className="md:hidden" />
        </div>
        <p className="mt-0.5 line-clamp-2 text-[13px] text-ink-2 md:line-clamp-1" title={c.how}>
          {c.how || <span className="text-muted">–</span>}
        </p>
      </div>
      <p className="mt-2 line-clamp-3 text-[13.5px] text-ink-2 md:mt-0 md:line-clamp-2" title={c.planOfAction}>
        <span className="font-medium text-muted md:hidden">Plan: </span>
        {c.planOfAction || <span className="text-muted">–</span>}
      </p>
      <div className="hidden md:block">
        <StatusPill status={c.status} />
      </div>
    </>
  );

  const header = (first: string, cols: [string, string, string]) => (
    <div className={`${ROW} hidden border-b border-line bg-cream/50 px-5 py-2.5 text-[12.5px] font-medium text-muted`}>
      <span>{first}</span>
      <span>Plan of action</span>
      <span>Status</span>
      <span className="text-right">{cols[0]}</span>
      <span className="text-right">{cols[1]}</span>
      <span>{cols[2]}</span>
      <span className="sr-only">Edit</span>
    </div>
  );

  return (
    <div>
      <PageHeader
        title={`${meta.title} channels`}
        description={`${meta.line}. A lead counts for a channel when its source is the channel's name.`}
        actions={
          canEdit ? (
            <ActionModal
              label="Add channel"
              icon={<Plus size={15} aria-hidden />}
              title={`Add an ${dir.toLowerCase()} channel`}
              description="Use the exact name leads will have as their source."
              action={addChannel}
              submitLabel="Add channel"
              pendingText="Adding…"
              size="md"
              stayOnSuccess
            >
              <input type="hidden" name="direction" value={dir} />
              <Field label="Name" htmlFor="nc-name">
                <Input id="nc-name" name="name" maxLength={80} required autoFocus />
              </Field>
              <Field label="How it works" htmlFor="nc-how">
                <Textarea id="nc-how" name="how" rows={2} maxLength={300} placeholder="What it is and how we use it" />
              </Field>
            </ActionModal>
          ) : null
        }
      />

      <Segmented
        className="mb-4"
        label="Direction"
        active={dir}
        items={DIRS.map((d) => ({ key: d.key, label: d.title, href: `/channels?dir=${d.slug}`, count: of(d.key).length }))}
      />

      <Card className="overflow-hidden">
        {sources.length ? (
          <>
            {header("Channel", ["This month", "All time", "Last lead"])}
            <ul>
              {sources.map((c) => {
                const p = perfFor(c);
                const leadsHref = canSeeLeads && p.all ? `/leads?source=${encodeURIComponent(p.source)}` : null;
                return (
                  <li key={c.id} className={`${ROW} border-b border-line/70 px-5 py-3.5 last:border-0`}>
                    {rowStart(c)}
                    {/* Desktop: three number columns. */}
                    <p className="hidden text-right text-[15px] font-semibold text-ink tabular-nums md:block">{fmtNum(p.month)}</p>
                    <p className="hidden text-right tabular-nums md:block">
                      {leadsHref ? (
                        <Link href={leadsHref} className="text-[15px] font-semibold text-ink underline-offset-2 hover:text-brand-text hover:underline" title={`Open the ${p.source} leads`}>
                          {fmtNum(p.all)}
                        </Link>
                      ) : (
                        <span className="text-[15px] font-semibold text-ink">{fmtNum(p.all)}</span>
                      )}
                      {p.won ? <span className="mt-0.5 block text-[12px] text-[#1d7a51]">{fmtNum(p.won)} won</span> : null}
                    </p>
                    <p className="hidden pt-0.5 text-[13px] text-ink-2 md:block" title={p.last ? fmtDate(p.last) : undefined}>
                      {p.last ? daysAgo(p.last, today) : <span className="text-muted">None yet</span>}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-3 md:mt-0 md:-mr-2 md:block md:text-right">
                      {/* Phone: the numbers on one line, Edit beside them. */}
                      <p className="text-[13px] text-ink-2 tabular-nums md:hidden">
                        {p.all ? (
                          <>
                            <span className="font-semibold text-ink">{fmtNum(p.month)}</span> this month · <span className="font-semibold text-ink">{fmtNum(p.all)}</span> all time
                            {p.won ? <> · {fmtNum(p.won)} won</> : null}
                            {p.last ? <> · last {daysAgo(p.last, today).toLowerCase()}</> : null}
                          </>
                        ) : (
                          <span className="text-muted">No leads yet</span>
                        )}
                      </p>
                      {editButton(c)}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <EmptyState title={`No ${dir.toLowerCase()} channels yet`}>{canEdit ? "Add the first one with Add channel." : "An admin can add channels here."}</EmptyState>
        )}
      </Card>

      {finders.length ? (
        <section className="mt-8" aria-labelledby="email-finders">
          <h2 id="email-finders" className="font-display text-[18px] font-semibold tracking-[-0.01em] text-ink">
            Email finders
          </h2>
          <p className="mt-0.5 mb-3 text-[13.5px] text-muted">
            They find work emails for leads we already have, tried in this order. Counted in credits used, not leads. Daily limits are in Settings.
          </p>
          <Card className="overflow-hidden">
            {header("Tool", ["This month", "Today", "Last used"])}
            <ul>
              {finders.map((c) => {
                const u = usageFor(c);
                return (
                  <li key={c.id} className={`${ROW} border-b border-line/70 px-5 py-3.5 last:border-0`}>
                    {rowStart(c)}
                    <p className="hidden text-right text-[15px] font-semibold text-ink tabular-nums md:block">{fmtNum(u.month)}</p>
                    <p className="hidden text-right tabular-nums md:block">
                      <span className="text-[15px] font-semibold text-ink">{fmtNum(u.today)}</span>
                      {u.cap !== undefined ? <span className="text-[13px] text-muted"> of {fmtNum(u.cap)}</span> : null}
                    </p>
                    <p className="hidden pt-0.5 text-[13px] text-ink-2 md:block" title={u.last ? fmtDate(u.last) : undefined}>
                      {u.last ? daysAgo(u.last, today) : <span className="text-muted">Not used yet</span>}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-3 md:mt-0 md:-mr-2 md:block md:text-right">
                      <p className="text-[13px] text-ink-2 tabular-nums md:hidden">
                        <span className="font-semibold text-ink">{fmtNum(u.month)}</span> this month · <span className="font-semibold text-ink">{fmtNum(u.today)}</span>
                        {u.cap !== undefined ? ` of ${fmtNum(u.cap)}` : ""} today
                        {u.last ? <> · last {daysAgo(u.last, today).toLowerCase()}</> : null}
                      </p>
                      {editButton(c)}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        </section>
      ) : null}
    </div>
  );
}
