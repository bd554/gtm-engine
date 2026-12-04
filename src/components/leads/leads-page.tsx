/**
 * /leads: the merged leads and posts page.
 * Tab 1 "Leads" (list or board), tab 2 "Posts checked" (?tab=posts).
 */
import Link from "next/link";
import { Ban, Kanban, LayoutList, RefreshCw } from "lucide-react";
import { business } from "@/config/business";
import { can, type CurrentUser } from "@/lib/auth";
import { aiEnabled } from "@/lib/ai";
import { AddLeadButton } from "@/components/intake/add-lead-button";
import { ButtonLink, Card, EmptyState, FilterBar, Input, Notice, PageHeader, Segmented, Select, buttonClass } from "@/components/ui";
import { fmtNum } from "@/lib/format";
import { CLIENT_STATUSES, OUT_OF_FUNNEL } from "@/lib/vocab";
import { ActionButton } from "./auto-submit";
import { BOARD_LIMIT, CHANNEL_FILTERS, PAGE_SIZE, TIER_FILTERS, filterQuery, hasFilters, loadLeadCounts, loadLeadList, loadLeadSources, parseFilters, showValue, type LeadFilters } from "./data";
import { LeadBoard } from "./lead-board";
import { LeadTable } from "./lead-table";
import { curateAction } from "./post-actions";
import { AddPostButton } from "./post-modals";
import { PostsTab } from "./posts-tab";
import { one } from "./side";
import { ownerMap } from "./owner";
import { teammates, type Teammate } from "@/lib/people";

type SP = Record<string, string | string[] | undefined>;

/** The same tab and view with every filter cleared. */
const EMPTY_FILTERS = (f: LeadFilters): LeadFilters => ({ ...parseFilters({}), track: f.track, view: f.view });

const BASE = "/leads";

const SORT_OPTIONS = [
  { value: "", label: "Newest first" },
  { value: "score", label: "Best first (Hot to Park)" },
];

const GROUP_OPTIONS = [
  { value: "", label: "One list" },
  { value: "day", label: "Split by day" },
];

const TIER_OPTIONS = TIER_FILTERS.map((t) => ({ value: t, label: t === "Grow" ? "Grow (accounts to grow)" : t }));

function Pager({ f, page, pages, total }: { f: LeadFilters; page: number; pages: number; total: number }) {
  if (pages <= 1) return null;
  const from = (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(total, page * PAGE_SIZE);
  return (
    <nav className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px] text-muted" aria-label="Pages">
      <span>
        {fmtNum(from)}–{fmtNum(to)} of {fmtNum(total)}
      </span>
      <span className="flex gap-2">
        {page > 1 ? (
          <Link href={`${BASE}${filterQuery(f, { page: page - 1 > 1 ? page - 1 : null })}`} className={buttonClass("outline", "sm")}>
            Previous
          </Link>
        ) : null}
        {page < pages ? (
          <Link href={`${BASE}${filterQuery(f, { page: page + 1 })}`} className={buttonClass("outline", "sm")}>
            Next
          </Link>
        ) : null}
      </span>
    </nav>
  );
}

/** The one Show dropdown: where you are in the funnel, plus closed and archived. */
function showOptions(due: number) {
  return [
    { value: "", label: "Open leads" },
    { value: "due", label: due ? `Follow-ups due (${fmtNum(due)})` : "Follow-ups due" },
    { group: "One stage", options: CLIENT_STATUSES.filter((s) => !(OUT_OF_FUNNEL as readonly string[]).includes(s)) },
    {
      group: "Closed",
      options: [
        { value: "closed", label: "Parked and lost" },
        { value: "archived", label: "Archived" },
        { value: "all", label: "Everything" },
      ],
    },
  ];
}

function LeadFilterBar({ f, sources, due, total, team, meId }: { f: LeadFilters; sources: string[]; due: number; total: number; team: Teammate[]; meId: number }) {
  const ownerOptions = [
    { value: "me", label: "Mine" },
    { value: "none", label: "Nobody yet" },
    ...team.filter((t) => t.id !== meId).map((t) => ({ value: String(t.id), label: `${t.label}'s` })),
  ];
  const sourceOptions = f.source && !sources.includes(f.source) ? [f.source, ...sources] : sources;
  const board = f.view === "board";
  const filtered = hasFilters(f);
  return (
    <FilterBar
      // Not keyed on the search text: the box would be rebuilt mid-typing (see FilterBar).
      key={filterQuery(f, { page: null, q: null })}
      action={BASE}
      // An old ?minScore link keeps working until cleared; the Sort menu covers score now.
      hidden={{ tab: f.track === "grow" ? "grow" : undefined, view: board ? "board" : undefined, minScore: f.minScore === null ? undefined : String(f.minScore) }}
      clearHref={`${BASE}${filterQuery(EMPTY_FILTERS(f), {})}`}
      filtered={filtered}
      right={
        <span className="text-[13px] whitespace-nowrap text-muted tabular-nums">
          {fmtNum(total)} {total === 1 ? "lead" : "leads"}
        </span>
      }
      moreActive={[showValue(f) !== showValue(EMPTY_FILTERS(f)), f.owner, f.source, f.tier, f.channel, f.sort === "score", !board && f.group === "day"].filter(Boolean).length}
      more={
        <>
          <Select name="show" aria-label="Show" options={showOptions(due)} defaultValue={showValue(f)} />
          <Select name="owner" aria-label="Whose leads" placeholder="Everyone's" options={ownerOptions} defaultValue={f.owner} />
          <Select name="source" aria-label="Source" placeholder="All sources" options={sourceOptions} defaultValue={f.source} />
          <Select name="tier" aria-label="Tier" placeholder="All tiers" options={TIER_OPTIONS} defaultValue={f.tier} />
          <Select name="channel" aria-label="Channel" placeholder="Any channel" options={[...CHANNEL_FILTERS]} defaultValue={f.channel} />
          <Select name="sort" aria-label="Sort" options={SORT_OPTIONS} defaultValue={f.sort === "score" ? "score" : ""} />
          {board ? null : <Select name="group" aria-label="Split by day" options={GROUP_OPTIONS} defaultValue={f.group === "day" ? "day" : ""} />}
        </>
      }
    >
      <Input name="q" type="search" defaultValue={f.q} placeholder="Search leads" aria-label="Search name, company, email, city or website" className="min-w-0 flex-1 sm:min-w-[220px] sm:max-w-[300px]" />
    </FilterBar>
  );
}

async function LeadsTab({ sp, canEdit, due, meId }: { sp: SP; canEdit: boolean; due: number; meId: number }) {
  const f = parseFilters(sp);
  const [list, sources, team] = await Promise.all([loadLeadList(f, meId), loadLeadSources(), teammates()]);
  const owners = ownerMap(team);
  const filtered = hasFilters(f);
  const board = f.view === "board";
  // The default board shows the empty funnel columns; any other Show choice shows only columns with leads.
  const funnel = !f.status && f.show === "open";

  return (
    <>
      <LeadFilterBar f={f} sources={sources} due={due} total={list.total} team={team} meId={meId} />

      {list.total === 0 && (!board || !funnel) ? (
        <Card>
          {filtered ? (
            <EmptyState
              title="No leads match these filters"
              action={
                <ButtonLink href={`${BASE}${filterQuery(EMPTY_FILTERS(f), {})}`} variant="outline" size="sm">
                  Clear filters
                </ButtonLink>
              }
            >
              Try a shorter search, or pick “Everything” under Show.
            </EmptyState>
          ) : f.track === "grow" ? (
            <EmptyState title="No accounts to grow yet">
              High-fit companies with no ask yet land here: from the daily lead run and from posts the hourly check found with no ask. Or set a lead’s Track to “Account to grow”.
            </EmptyState>
          ) : (
            <EmptyState title="No leads yet">
              The hourly post check and the morning brief add leads here. Found one yourself? Use “Add lead” with a screenshot.
            </EmptyState>
          )}
        </Card>
      ) : board ? (
        <>
          {list.total > BOARD_LIMIT ? (
            <Notice className="mb-3">
              Showing the newest {fmtNum(BOARD_LIMIT)} of {fmtNum(list.total)}. Use search or Show to narrow it down.
            </Notice>
          ) : null}
          <LeadBoard rows={list.rows} today={list.today} canEdit={canEdit} funnel={funnel} owners={owners} />
        </>
      ) : (
        <>
          <Card className="overflow-hidden">
            <LeadTable rows={list.rows} today={list.today} owners={owners} canEdit={canEdit} byDay={f.group === "day"} />
          </Card>
          <Pager f={f} page={list.page} pages={list.pages} total={list.total} />
        </>
      )}
    </>
  );
}

/** The whole /leads page. The route file is a thin wrapper. */
export async function LeadsPage({ user, searchParams }: { user: CurrentUser; searchParams: SP }) {
  const tabRaw = one(searchParams.tab);
  const tab = tabRaw === "posts" ? "posts" : tabRaw === "rejected" ? "rejected" : tabRaw === "grow" ? "grow" : "leads";
  const canEdit = can(user, "leads.edit");
  // Initialize fallback counts
  const emptyCounts = { active: 0, grow: 0, due: 0, postsWaiting: 0, rejectedWeek: 0 };
  let counts = emptyCounts;
  try {
    counts = await loadLeadCounts(tab === "grow" ? "grow" : "leads");
  } catch (error) {
    console.error("LeadsPage loadLeadCounts error:", error);
  }
  const view = one(searchParams.view) === "board" ? "board" : "list";
  // Keep the filters when switching between List and Board (minus the paging and the status, which the board ignores).
  const f = parseFilters(searchParams);
  const ai = aiEnabled();

  return (
    <>
      <PageHeader
        title="Leads"
        description={`Businesses that might buy from ${business.company.name}, found by the GTM engine or added by you.`}
        actions={
          <>
            <ButtonLink href="/leads/never-email" variant="ghost">
              <Ban size={15} aria-hidden />
              Never-email list
            </ButtonLink>
            {canEdit ? <AddLeadButton /> : null}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Leads or posts"
          active={tab}
          items={[
            { key: "leads", label: "Leads", href: BASE, count: counts.active },
            { key: "grow", label: "Accounts to grow", href: `${BASE}?tab=grow`, count: counts.grow },
            { key: "posts", label: "Posts checked", href: `${BASE}?tab=posts`, count: counts.postsWaiting },
            { key: "rejected", label: "Rejected", href: `${BASE}?tab=rejected`, count: counts.rejectedWeek },
          ]}
        />
        {tab === "rejected" ? null : tab !== "posts" ? (
          // Phones always get the list (a board needs a wide screen); the Leads tab goes back to it.
          <Segmented
            className="hidden! sm:inline-flex!"
            label="View"
            active={view}
            items={[
              { key: "list", label: "List", href: `${BASE}${filterQuery(f, { view: null, page: null })}`, icon: <LayoutList size={15} aria-hidden /> },
              { key: "board", label: "Board", href: `${BASE}${filterQuery(f, { view: "board", page: null })}`, icon: <Kanban size={15} aria-hidden /> },
            ]}
          />
        ) : canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <AddPostButton />
            <ActionButton
              action={curateAction}
              label="Check waiting posts now"
              pendingLabel="Claude is reading…"
              icon={<RefreshCw size={14} aria-hidden />}
              disabled={!ai}
              title={ai ? "Runs the same check as the hourly run, on up to 25 waiting posts" : "Claude isn't connected yet, so the check can't run"}
            />
          </div>
        ) : null}
      </div>

      {tab === "posts" || tab === "rejected" ? <PostsTab sp={searchParams} canEdit={canEdit} mode={tab} /> : <LeadsTab sp={searchParams} canEdit={canEdit} due={counts.due} meId={user.id} />}
    </>
  );
}
