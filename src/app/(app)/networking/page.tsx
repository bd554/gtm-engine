import { actorOf, teammates, type Teammate } from "@/lib/people";
import Link from "next/link";
import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { NotebookPen } from "lucide-react";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { fmtAgo, fmtDate } from "@/lib/dates";
import { clampInt } from "@/lib/format";
import { Card, EmptyState, Field, FilterBar, Input, PageHeader, Segmented, Textarea } from "@/components/ui";
import { ActionModal } from "@/components/admin/action-modal";
import { PersonRow } from "@/components/brief/person-row";
import { Pager, one } from "@/components/brief/text";
import { AddPersonButton } from "@/components/intake/add-person-button";
import { saveFounderNotes } from "./actions";
import { splitNotes } from "./notes";

export const metadata = { title: "Networking" };

const PAGE_SIZE = 20;

/** The tabs, in the order people move through them. `next` is the one-line "what now" for that tab. */
const TABS = [
  {
    key: "suggested",
    label: "To connect",
    next: "Copy the note, send it on LinkedIn yourself, then press Sent request.",
    emptyTitle: "No one to connect with",
    empty: "The morning founder brief adds a few people each day, or add someone from a screenshot.",
  },
  {
    key: "requested",
    label: "Requested",
    next: "Requests you've sent. Press Connected when they accept.",
    emptyTitle: "No requests waiting",
    empty: "People you've sent a request to stay here until they accept.",
  },
  {
    key: "connected",
    label: "Connected",
    next: "You're connected. Press Talked after a chat or a call.",
    emptyTitle: "No new connections yet",
    empty: "Press Connected once someone accepts your request.",
  },
  {
    key: "talked",
    label: "Talked",
    next: "People you've had a chat or a call with.",
    emptyTitle: "No conversations yet",
    empty: "Press Talked after a chat or a call.",
  },
  {
    key: "skipped",
    label: "Skipped",
    next: "People you passed on. Press Skipped to put someone back.",
    emptyTitle: "No one skipped",
    empty: "People you skip land here, so you can put them back.",
  },
] as const;
type TabKey = (typeof TABS)[number]["key"];

export default async function NetworkingPage({ searchParams }: PageProps<"/networking">) {
  await requirePermission("brief.view");
  const sp = await searchParams;
  const status: TabKey = TABS.find((t) => t.key === one(sp.status))?.key ?? "suggested";
  const q = one(sp.q).slice(0, 100);
  const page = clampInt(one(sp.page), 1, 100_000, 1);

  let team: Teammate[] = [];
  let rows: typeof schema.founders.$inferSelect[] = [];
  let counts: { status: TabKey; n: number }[] = [];

  try {
    const db = await getDb();
    team = await teammates();
    const f = schema.founders;
    const search: SQL | undefined = q
      ? or(...[f.name, f.company, f.role, f.location, f.why, f.notes].map((col) => ilike(col, `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`)))
      : undefined;
    const where = and(search, eq(f.status, status));

    const results = await Promise.all([
      db
        .select()
        .from(f)
        .where(where)
        // New suggestions first; elsewhere whoever moved most recently.
        .orderBy(status === "suggested" ? desc(f.createdAt) : desc(f.updatedAt), desc(f.id))
        .limit(PAGE_SIZE)
        .offset((page - 1) * PAGE_SIZE),
      db.select({ status: f.status, n: sql<number>`count(*)::int` }).from(f).where(search).groupBy(f.status),
    ]);
    rows = results[0];
    counts = results[1].map(r => ({ status: r.status as TabKey, n: r.n }));
  } catch (error) {
    console.error("NetworkingPage database error:", error);
  }

  const link = (st: string) => {
    const p = new URLSearchParams();
    if (st !== "suggested") p.set("status", st);
    if (q) p.set("q", q);
    const s = p.toString();
    return s ? `/networking?${s}` : "/networking";
  };
  const total = counts.find((c) => c.status === status)?.n ?? 0;
  const tab = TABS.find((t) => t.key === status)!;

  return (
    <div>
      <PageHeader title="Networking" description={tab.next} actions={<AddPersonButton />} />

      <FilterBar
        action="/networking"
        hidden={{ status: status === "suggested" ? undefined : status }}
        clearHref={status === "suggested" ? "/networking" : `/networking?status=${status}`}
        filtered={Boolean(q)}
      >
        <Segmented
          label="Status"
          active={status}
          items={TABS.map((t) => ({ key: t.key, label: t.label, href: link(t.key), count: counts.find((c) => c.status === t.key)?.n ?? 0 }))}
        />
        <Input
          name="q"
          type="search"
          defaultValue={q}
          placeholder="Search name, company, notes"
          aria-label="Search people"
          className="min-w-[220px] flex-1 sm:ml-auto sm:max-w-[280px]"
        />
      </FilterBar>

      {rows.length ? (
        <Card>
          <div className="divide-y divide-line/70">
            {rows.map((r) => {
              const { addedBy, text } = splitNotes(r.notes);
              const touched = r.status !== "suggested" || r.updatedAt.getTime() - r.createdAt.getTime() > 60_000;
              return (
                <PersonRow
                  key={r.id}
                  person={r}
                  status={r.status}
                  item={{ id: r.id }}
                  meta={
                    <>
                      <span>
                        {r.briefDate ? (
                          <Link href={`/brief/${r.briefDate}`} className="-my-1.5 inline-block py-1.5 hover:text-brand-text hover:underline">
                            From the {fmtDate(r.briefDate)} brief
                          </Link>
                        ) : addedBy ? (
                          `Added by ${addedBy} from a screenshot, ${fmtDate(r.createdAt)}`
                        ) : (
                          `Added ${fmtDate(r.createdAt)}`
                        )}
                        {touched ? ` · Updated ${fmtAgo(r.updatedAt)}${r.updatedBy ? ` by ${actorOf(r.updatedBy, team).name}` : ""}` : null}
                      </span>
                      {text ? <span className="mt-1 line-clamp-2 block whitespace-pre-line text-ink-2">Notes: {text}</span> : null}
                    </>
                  }
                  actions={
                    <ActionModal
                      label={text ? "Edit notes" : "Add notes"}
                      icon={<NotebookPen size={14} aria-hidden />}
                      title={`Notes on ${r.name}`}
                      description="The whole team sees these: what you talked about, when to follow up."
                      action={saveFounderNotes}
                      submitLabel="Save notes"
                      variant="outline"
                    >
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="addedBy" value={addedBy} />
                      <Field label="Notes" htmlFor={`fn-${r.id}`}>
                        <Textarea id={`fn-${r.id}`} name="notes" rows={5} maxLength={1800} defaultValue={text} autoFocus />
                      </Field>
                    </ActionModal>
                  }
                />
              );
            })}
          </div>
        </Card>
      ) : (
        <Card>
          <EmptyState title={q ? `No one matches "${q}"` : tab.emptyTitle}>{q ? "Try another word, or another tab." : tab.empty}</EmptyState>
        </Card>
      )}

      <Pager page={page} pageSize={PAGE_SIZE} total={total} basePath="/networking" params={{ status: status === "suggested" ? undefined : status, q }} />
    </div>
  );
}
