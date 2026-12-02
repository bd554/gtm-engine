/**
 * Leads → Rejected → "Parked, scored 0-3": every client
 * lead the GTM engine scored 0-3 and parked, so it got no email and no DM. The
 * team re-rates one right here; 4 or more brings it back to New (the engine then
 * drafts its message), and the daily lead run learns from the change.
 */
import Link from "next/link";
import { and, desc, eq, ilike, ne, or, sql, type SQL } from "drizzle-orm";
import { ExternalLink } from "lucide-react";
import { getDb, schema } from "@/db";
import { business, formatMoney } from "@/config/business";
import type { Lead } from "@/db/schema";
import { Card, EmptyState, Input, ScorePill, Select, SubmitButton, buttonClass } from "@/components/ui";
import { fmtAgo } from "@/lib/dates";
import { fmtNum, toHref } from "@/lib/format";
import { FIT_OPTIONS, INTENT_OPTIONS } from "@/lib/score-words";
import { GROW_TRACK } from "@/lib/vocab";
import { rerateLeadAction } from "./actions";
import { leadHref, leadTitle } from "./side";

const PER_PAGE = 30;

/** Parked client leads (not accounts to grow), newest first: the Park tier and the minimum deal size. */
export async function loadParked(q: string, page: number) {
  const db = await getDb();
  const L = schema.leads;
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const where: SQL | undefined = and(
    eq(L.side, "client"),
    eq(L.status, "Parked"),
    eq(L.archived, false),
    ne(L.track, GROW_TRACK),
    q ? or(ilike(L.name, like), ilike(L.company, like), ilike(L.signalText, like), ilike(L.aiSummary, like), ilike(L.notes, like)) : undefined,
  );
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(L).where(where);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const p = Math.min(Math.max(1, page), pages);
  const rows = await db
    .select()
    .from(L)
    .where(where)
    .orderBy(desc(L.createdAt), desc(L.id))
    .limit(PER_PAGE)
    .offset((p - 1) * PER_PAGE);
  return { rows, total, page: p, pages };
}

function ParkedRow({ lead, canEdit }: { lead: Lead; canEdit: boolean }) {
  const post = toHref(lead.signalLink);
  const why = lead.scoreWhy || lead.aiSummary || lead.notes;
  return (
    <li className="grid grid-cols-1 gap-x-5 gap-y-2 px-5 py-3.5 md:grid-cols-[110px_minmax(0,1fr)_minmax(200px,280px)] xl:grid-cols-[110px_minmax(0,1fr)_minmax(220px,300px)_250px]">
      <div className="text-[13px]">
        <p className="font-medium text-ink">{fmtAgo(lead.createdAt)}</p>
        <p className="text-[12px] text-muted">{lead.source || "Unknown source"}</p>
      </div>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 text-[13px]">
          <Link href={leadHref(lead)} className="font-semibold text-ink underline-offset-2 hover:underline">
            {leadTitle(lead)}
          </Link>
          {post ? (
            <a href={post} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-brand-text underline-offset-2 hover:underline">
              Open post
              <ExternalLink size={12} aria-hidden />
            </a>
          ) : null}
        </div>
        {lead.signalText ? <p className="mt-0.5 line-clamp-2 text-[13.5px] leading-snug break-words text-ink-2">{lead.signalText}</p> : null}
      </div>

      <div className="min-w-0 text-[13px]">
        <ScorePill score={lead.score} fit={lead.fit} signal={lead.signal} tier={lead.tier} track={lead.track} />
        {why ? (
          <p className="mt-1 line-clamp-2 text-ink-2" title={why}>
            {why}
          </p>
        ) : null}
      </div>

      {canEdit ? (
        <form action={rerateLeadAction} className="flex flex-wrap items-center gap-1.5 md:col-start-2 xl:col-start-auto xl:justify-end">
          <input type="hidden" name="leadId" value={lead.id} />
          <Select name="fit" aria-label="Fit grade" options={FIT_OPTIONS.map((o) => ({ value: o.value, label: o.label.split(" · ")[0] }))} defaultValue={String(lead.fit)} className="h-9! w-[86px] sm:h-8! sm:text-[13px]!" />
          <Select name="signal" aria-label="Intent level" options={INTENT_OPTIONS.map((o) => ({ value: o.value, label: o.label.split(" · ")[0] }))} defaultValue={String(lead.signal)} className="h-9! w-[100px] sm:h-8! sm:text-[13px]!" />
          <Input name="why" maxLength={300} placeholder="Why (optional)" aria-label="Why you re-rated it" className="h-9! w-full sm:h-8! sm:text-[13px]! xl:w-[188px]" />
          <SubmitButton size="sm" variant="outline" pendingText="Saving…" title="Save the new grade. Hot or Warm moves it back to Leads, Grow to Accounts to grow; the next morning run learns from it.">
            Re-rate
          </SubmitButton>
        </form>
      ) : (
        <div className="hidden xl:block" />
      )}
    </li>
  );
}

/** The parked list, with its own empty state and paging links. */
export async function ParkedLeads({ q, page, canEdit, href }: { q: string; page: number; canEdit: boolean; href: (page: number) => string }) {
  const data = await loadParked(q, page);
  if (!data.rows.length) {
    return (
      <Card>
        <EmptyState title={q ? "No parked lead matches that" : "No parked leads"}>
          Leads the GTM engine parks (a Park grade, or a budget under {formatMoney(business.minDealSize)}) wait here with no email or DM. Re-rate one to Hot, Warm or Grow to move it forward.
        </EmptyState>
      </Card>
    );
  }
  return (
    <>
      <Card className="overflow-hidden">
        <ul className="divide-y divide-line/70">
          {data.rows.map((lead) => (
            <ParkedRow key={lead.id} lead={lead} canEdit={canEdit} />
          ))}
        </ul>
      </Card>
      {data.pages > 1 ? (
        <nav className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px] text-muted" aria-label="Pages">
          <span>
            Page {fmtNum(data.page)} of {fmtNum(data.pages)} · {fmtNum(data.total)} parked leads
          </span>
          <span className="flex gap-2">
            {data.page > 1 ? (
              <Link href={href(data.page - 1)} className={buttonClass("outline", "sm")}>
                Previous
              </Link>
            ) : null}
            {data.page < data.pages ? (
              <Link href={href(data.page + 1)} className={buttonClass("outline", "sm")}>
                Next
              </Link>
            ) : null}
          </span>
        </nav>
      ) : null}
    </>
  );
}
