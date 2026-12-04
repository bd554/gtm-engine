/**
 * The "Posts checked" tab of /leads (the old /signals page): every post the
 * hourly post check looked at, with Claude's verdict. Compact rows, not cards.
 * The "Rejected" tab is the same list held to rejected
 * posts, with a search, so the team can rescue one: "Make a lead" right there.
 */
import Link from "next/link";
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { ExternalLink } from "lucide-react";
import { getDb, schema } from "@/db";
import { business, formatMoney } from "@/config/business";
import type { Signal } from "@/db/schema";
import { Badge, Card, EmptyState, FilterBar, Input, Notice, Segmented, Select, SubmitButton, buttonClass, type Tone } from "@/components/ui";
import { fmtAgo } from "@/lib/dates";
import { clampInt, fmtNum, toHref } from "@/lib/format";
import { PLATFORM_LABEL, SIGNAL_SOURCES } from "@/lib/vocab";
import { parseId } from "./parse";
import { reopenSignalAction } from "./post-actions";
import { DropButton, MakeLeadButton } from "./post-modals";
import { ParkedLeads } from "./parked-leads";
import { leadHref, leadTitle, one, SIGNAL_SOURCE_CHANNEL } from "./side";

const PER_PAGE = 30;

export const VERDICTS = {
  waiting: { label: "Waiting", statuses: ["new", "error"] },
  leads: { label: "Became leads", statuses: ["lead", "duplicate"] },
  dropped: { label: "Dropped", statuses: ["rejected"] },
  all: { label: "All", statuses: null },
} as const;
export type VerdictKey = keyof typeof VERDICTS;

const STATUS_LOOK: Record<string, { label: string; tone: Tone }> = {
  new: { label: "Waiting", tone: "warn" },
  error: { label: "Check failed", tone: "bad" },
  lead: { label: "Became a lead", tone: "ok" },
  duplicate: { label: "Already a lead", tone: "brand" },
  rejected: { label: "Dropped", tone: "idle" },
};

const SOURCE_OPTIONS = SIGNAL_SOURCES.map((s) => ({ value: s, label: SIGNAL_SOURCE_CHANNEL[s] ?? s }));

type SP = Record<string, string | string[] | undefined>;

export type PostsMode = "posts" | "rejected";
/** In the Rejected tab: rejected posts, or parked leads. */
export type RejectedKind = "posts" | "parked";
export type PostFilters = { mode: PostsMode; kind: RejectedKind; verdict: VerdictKey; source: string; q: string; page: number };

export type PostsData = {
  rows: { signal: Signal; lead: { id: number; side: string; name: string; company: string } | null }[];
  total: number;
  page: number;
  pages: number;
  verdictCounts: Record<VerdictKey, number>;
};

export function parsePostFilters(sp: SP, mode: PostsMode = "posts"): PostFilters {
  const v = one(sp.verdict);
  const source = one(sp.source);
  return {
    mode,
    kind: mode === "rejected" && one(sp.kind) === "parked" ? "parked" : "posts",
    verdict: mode === "rejected" ? "dropped" : (Object.keys(VERDICTS) as string[]).includes(v) ? (v as VerdictKey) : "waiting",
    source: (SIGNAL_SOURCES as readonly string[]).includes(source) ? source : "",
    q: one(sp.q).trim().slice(0, 100),
    page: clampInt(one(sp.page) || "1", 1, 100_000, 1),
  };
}

function postsHref(f: PostFilters, over: Partial<PostFilters> = {}): string {
  const g = { ...f, ...over };
  const q = new URLSearchParams({ tab: g.mode });
  if (g.mode === "posts" && g.verdict !== "waiting") q.set("verdict", g.verdict);
  if (g.mode === "rejected" && g.kind === "parked") q.set("kind", "parked");
  if (g.source) q.set("source", g.source);
  if (g.q) q.set("q", g.q);
  if (g.page > 1) q.set("page", String(g.page));
  return `/leads?${q.toString()}`;
}

async function loadPosts(f: PostFilters): Promise<PostsData> {
  const db = await getDb();
  const S = schema.signals;
  const statuses = VERDICTS[f.verdict].statuses;
  const like = `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const sourceCond = and(f.source ? eq(S.source, f.source) : undefined, f.q ? or(ilike(S.text, like), ilike(S.title, like), ilike(S.author, like), ilike(S.verdict, like)) : undefined);
  const where: SQL | undefined = and(statuses ? inArray(S.status, [...statuses]) : undefined, sourceCond);

  const [counts, [{ total }]] = await Promise.all([
    db.select({ status: S.status, n: sql<number>`count(*)::int` }).from(S).where(sourceCond).groupBy(S.status),
    db.select({ total: sql<number>`count(*)::int` }).from(S).where(where),
  ]);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const page = Math.min(f.page, pages);
  const order =
    f.verdict === "waiting"
      ? [sql`${S.postedAt} desc nulls last`, desc(S.createdAt), desc(S.id)]
      : [sql`coalesce(${S.processedAt}, ${S.createdAt}) desc`, desc(S.id)];
  const rows = await db
    .select({
      signal: S,
      lead: { id: schema.leads.id, side: schema.leads.side, name: schema.leads.name, company: schema.leads.company },
    })
    .from(S)
    .leftJoin(schema.leads, eq(schema.leads.id, S.leadId))
    .where(where)
    .orderBy(...order)
    .limit(PER_PAGE)
    .offset((page - 1) * PER_PAGE);

  const by = new Map(counts.map((c) => [c.status, c.n]));
  const sum = (keys: readonly string[] | null) => (keys ? keys.reduce((a, k) => a + (by.get(k) ?? 0), 0) : counts.reduce((a, c) => a + c.n, 0));
  const verdictCounts = Object.fromEntries((Object.keys(VERDICTS) as VerdictKey[]).map((k) => [k, sum(VERDICTS[k].statuses)])) as Record<VerdictKey, number>;
  return { rows, total, page, pages, verdictCounts };
}

async function loadFlashLead(raw: string) {
  const id = parseId(raw);
  if (!id) return null;
  const db = await getDb();
  return (await db.query.leads.findFirst({ where: eq(schema.leads.id, id), columns: { id: true, side: true, name: true, company: true } })) ?? null;
}

function PostRow({
  signal,
  lead,
  canEdit,
  verdict,
}: {
  signal: Signal;
  lead: { id: number; side: string; name: string; company: string } | null;
  canEdit: boolean;
  verdict: VerdictKey;
}) {
  const waiting = signal.status === "new" || signal.status === "error";
  const url = toHref(signal.url);
  const authorUrl = toHref(signal.authorUrl);
  const sourceLabel = SIGNAL_SOURCE_CHANNEL[signal.source] ?? signal.source;
  const look = STATUS_LOOK[signal.status] ?? { label: signal.status, tone: "idle" as Tone };
  const long = signal.text.length > 220;
  // The tab already says "Waiting" / "Dropped": only show the pill when it adds something.
  const obvious = (verdict === "waiting" && signal.status === "new") || (verdict === "dropped" && signal.status === "rejected") || (verdict === "leads" && signal.status === "lead");

  return (
    <li className="grid grid-cols-1 gap-x-5 gap-y-2 px-5 py-3.5 md:grid-cols-[110px_minmax(0,1fr)_minmax(200px,280px)] xl:grid-cols-[110px_minmax(0,1fr)_minmax(220px,300px)_170px]">
      <div className="text-[13px]">
        <p className="font-medium text-ink">{fmtAgo(signal.postedAt ?? signal.createdAt)}</p>
        <p className="text-[12px] text-muted">
          {PLATFORM_LABEL[signal.platform] ?? signal.platform} · {sourceLabel}
        </p>
      </div>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 text-[13px]">
          {signal.author ? (
            authorUrl ? (
              <a href={authorUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline-offset-2 hover:underline">
                {signal.author}
              </a>
            ) : (
              <span className="font-semibold text-ink">{signal.author}</span>
            )
          ) : (
            <span className="text-muted">Unknown author</span>
          )}
          {url ? (
            <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-brand-text underline-offset-2 hover:underline">
              Open post
              <ExternalLink size={12} aria-hidden />
            </a>
          ) : null}
        </div>
        {signal.title ? <p className="mt-0.5 truncate text-[13.5px] font-medium text-ink">{signal.title}</p> : null}
        {signal.text ? <p className="mt-0.5 line-clamp-2 text-[13.5px] leading-snug break-words text-ink-2">{signal.text}</p> : null}
        {long ? (
          <details className="group mt-0.5">
            <summary className="cursor-pointer list-none text-[12.5px] font-medium text-brand-text [&::-webkit-details-marker]:hidden">
              <span className="group-open:hidden">Read all</span>
              <span className="hidden group-open:inline">Hide</span>
            </summary>
            <p className="mt-1.5 rounded-[10px] border border-line bg-cream/50 px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap break-words text-ink-2">{signal.text}</p>
          </details>
        ) : null}
      </div>

      <div className="min-w-0 text-[13px]">
        {obvious ? null : <Badge tone={look.tone}>{look.label}</Badge>}
        {signal.verdict ? (
          <p className={obvious ? "line-clamp-2 text-ink-2" : "mt-1 line-clamp-2 text-ink-2"} title={signal.verdict}>
            {signal.verdict}
          </p>
        ) : null}
        <p className="mt-0.5 text-[12px] text-muted">
          {lead ? (
            <Link href={leadHref(lead)} className="font-medium text-brand-text underline-offset-2 hover:underline">
              Open lead: {leadTitle(lead)}
            </Link>
          ) : null}
          {lead && signal.processedAt ? " · " : null}
          {signal.processedAt ? `checked ${fmtAgo(signal.processedAt)}` : null}
        </p>
      </div>

      {canEdit && (waiting || signal.status === "rejected") ? (
        <div className="flex flex-wrap items-start gap-1.5 md:col-start-2 xl:col-start-auto xl:justify-end">
          {waiting ? (
            <>
              <MakeLeadButton signalId={signal.id} author={signal.author} sourceLabel={sourceLabel} />
              <DropButton signalId={signal.id} />
            </>
          ) : (
            <>
              <MakeLeadButton signalId={signal.id} author={signal.author} sourceLabel={sourceLabel} />
              <form action={reopenSignalAction}>
                <input type="hidden" name="signalId" value={signal.id} />
                <SubmitButton size="sm" variant="ghost" pendingText="Moving…" title="Back to Waiting: the next check looks at it again">
                  Check again
                </SubmitButton>
              </form>
            </>
          )}
        </div>
      ) : (
        <div className="hidden xl:block" />
      )}
    </li>
  );
}

/** Body of the Posts checked tab (the tab row above it belongs to the page). */
export async function PostsTab({ sp, canEdit, mode = "posts" }: { sp: SP; canEdit: boolean; mode?: PostsMode }) {
  const f = parsePostFilters(sp, mode);
  const rejectedTab = mode === "rejected";
  const parkedView = rejectedTab && f.kind === "parked";
  // Initialize fallback data
  let data: PostsData = { rows: [], total: 0, page: 1, pages: 1, verdictCounts: { waiting: 0, leads: 0, dropped: 0, all: 0 } };
  try {
    data = await loadPosts(f);
  } catch (error) {
    console.error("PostsTab loadPosts error:", error);
  }
  let added: Awaited<ReturnType<typeof loadFlashLead>> = null;
  let dup: Awaited<ReturnType<typeof loadFlashLead>> = null;
  try {
    [added, dup] = await Promise.all([
      one(sp.added) ? loadFlashLead(one(sp.added)) : Promise.resolve(null),
      one(sp.dup) ? loadFlashLead(one(sp.dup)) : Promise.resolve(null),
    ]);
  } catch (error) {
    console.error("PostsTab loadFlashLead error:", error);
  }

  return (
    <>
      {added ? (
        <Notice tone="ok" className="mb-4">
          Added {leadTitle(added)} as a lead.{" "}
          <Link href={leadHref(added)} className="font-medium text-brand-text underline-offset-2 hover:underline">
            Open the lead
          </Link>
        </Notice>
      ) : null}
      {dup ? (
        <Notice tone="warn" className="mb-4">
          That one is already a lead, so the post was marked as a duplicate.{" "}
          <Link href={leadHref(dup)} className="font-medium text-brand-text underline-offset-2 hover:underline">
            Open the lead
          </Link>
        </Notice>
      ) : null}

      {rejectedTab ? (
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Segmented
            label="What was turned down"
            active={f.kind}
            items={[
              { key: "posts", label: "Rejected posts", href: postsHref(f, { kind: "posts", page: 1 }) },
              { key: "parked", label: "Parked leads", href: postsHref(f, { kind: "parked", page: 1, source: "" }) },
            ]}
          />
          <p className="max-w-[640px] text-[13.5px] text-ink-2">
            {parkedView ? (
              <>
                Leads the GTM engine parked (a Park grade, or a stated budget under {formatMoney(business.minDealSize)}): they get no email and no DM. If you rate one higher, press <span className="font-medium">Re-rate</span>: Hot or Warm moves it back to Leads and gets its message, Grow moves it to Accounts to grow, and the next morning run learns from your grade.
              </>
            ) : (
              <>
                Everything the GTM engine turned down, newest first, with its reason: posts from the hourly check, and jobs, news and companies the morning run dropped. If one is really a lead, press <span className="font-medium">Make a lead</span>.{" "}
                <span className="text-muted">Check again sends a post back for another look.</span>
              </>
            )}
          </p>
        </div>
      ) : null}
      <FilterBar
        key={postsHref(f)}
        action="/leads"
        hidden={{ tab: mode, kind: parkedView ? "parked" : undefined, verdict: rejectedTab || f.verdict === "waiting" ? undefined : f.verdict }}
        clearHref={postsHref(f, { source: "", q: "", page: 1 })}
        filtered={Boolean(f.source || f.q)}
      >
        {rejectedTab ? (
          <Input name="q" type="search" defaultValue={f.q} placeholder={parkedView ? "Search a name, company or post" : "Search the post or the reason"} maxLength={100} size={30} aria-label={parkedView ? "Search parked leads" : "Search rejected posts"} />
        ) : (
          <Segmented
            label="Verdict"
            active={f.verdict}
            items={(Object.keys(VERDICTS) as VerdictKey[]).map((k) => ({
              key: k,
              label: VERDICTS[k].label,
              href: postsHref(f, { verdict: k, page: 1 }),
              count: data.verdictCounts[k],
            }))}
          />
        )}
        {parkedView ? null : <Select name="source" aria-label="Source" placeholder="All sources" options={SOURCE_OPTIONS} defaultValue={f.source} />}
      </FilterBar>

      {parkedView ? <ParkedLeads q={f.q} page={f.page} canEdit={canEdit} href={(page) => postsHref(f, { page })} /> : null}

      {parkedView ? null : data.rows.length === 0 ? (
        <Card>
          {f.verdict === "waiting" ? (
            <EmptyState title="Nothing waiting">Every hour the post check pulls new posts from SnitchFeed, F5Bot and AyeWatch, and Claude decides on each one.</EmptyState>
          ) : f.verdict === "leads" ? (
            <EmptyState title="No posts have become leads yet">Posts that you or Claude turn into leads show up here, with a link to the lead.</EmptyState>
          ) : f.verdict === "dropped" ? (
            <EmptyState title={f.q ? "No rejected post matches that" : "Nothing rejected"}>Posts turned down, by you or Claude, show up here with the reason.</EmptyState>
          ) : (
            <EmptyState title="No posts yet">Every hour the post check pulls new posts from SnitchFeed, F5Bot and AyeWatch.</EmptyState>
          )}
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line/70">
            {data.rows.map(({ signal, lead }) => (
              <PostRow key={signal.id} signal={signal} lead={lead} canEdit={canEdit} verdict={f.verdict} />
            ))}
          </ul>
        </Card>
      )}

      {!parkedView && data.pages > 1 ? (
        <nav className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px] text-muted" aria-label="Pages">
          <span>
            Page {fmtNum(data.page)} of {fmtNum(data.pages)} · {fmtNum(data.total)} posts
          </span>
          <span className="flex gap-2">
            {data.page > 1 ? (
              <Link href={postsHref(f, { page: data.page - 1 })} className={buttonClass("outline", "sm")}>
                Previous
              </Link>
            ) : null}
            {data.page < data.pages ? (
              <Link href={postsHref(f, { page: data.page + 1 })} className={buttonClass("outline", "sm")}>
                Next
              </Link>
            ) : null}
          </span>
        </nav>
      ) : null}
    </>
  );
}
