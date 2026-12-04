/**
 * Reach out → Sent: everyone reached in the last 14 days, by email (from the
 * Outbox) or by hand (DMs, replies on posts, calls: the Contacted list), with
 * who did it and what happened. Replaces the old Contacted page. Search looks
 * at every date.
 *
 * Each row: who was reached and how on the left; the outcome and the next
 * actions in one column on the right (under it on a phone).
 */
import Link from "next/link";
import { and, desc, gte, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import type { ReactNode } from "react";
import { getDb, schema } from "@/db";
import type { OutboxItem } from "@/db/schema";
import { addDays, daysBetween, fmtDate, fmtDateTime, istDayStart, todayIST, toYmd } from "@/lib/dates";
import { fmtNum, normEmail, truncate } from "@/lib/format";
import { SENT_STATUSES } from "@/lib/funnel";
import { CONTACT_OUTCOMES } from "@/lib/vocab";
import { isTracked, openLabel, openStats, openTrackingSince } from "@/lib/opens";
import { Avatar, ButtonLink, Card, CardHeader, EmptyState, FilterBar, Input, ShowMore, StatusPill, SubmitButton, buttonClass } from "@/components/ui";
import { markBounced, markOptedOut, markReplied, setContactOutcome, writeFollowUp } from "./actions";
import { contactedBy, type Mark } from "./activity";
import { AutoSelect } from "./auto-select";
import { ConfirmSubmit } from "./confirm-submit";
import { leadHref } from "./links";
import { personName, userNames, who, type Names } from "./people";
import { ADDED_BY_HAND, nextFollowUp } from "./rules";
import { AddContactButton } from "./sent-extras";
import { Toolbar } from "./toolbar";

const DAYS = 14;

type Contact = typeof schema.contacted.$inferSelect;
type Entry =
  | { kind: "email"; key: string; at: number; item: OutboxItem; followUp: boolean; by: string }
  | { kind: "contact"; key: string; at: number; row: Contact; by: string; note: string; added: boolean };

/** Who did it: the avatar's name and the words ("You", "Priya"). */
type By = { name: string; label: string };

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** What happened to an email, in the Contacted list's words. */
function emailOutcome(status: string): string {
  return status === "Sent" ? "No reply" : status;
}

export async function SentTab({
  q,
  me,
  canSend,
  canEdit,
  canSeeLeads,
  switcher,
  notice,
}: {
  q: string;
  me: string;
  canSend: boolean;
  canEdit: boolean;
  canSeeLeads: boolean;
  switcher: ReactNode;
  notice: ReactNode;
}) {
  const sinceYmd = addDays(todayIST(), -(DAYS - 1));
  const like = q ? `%${escapeLike(q)}%` : "";
  const O = schema.outbox;
  const C = schema.contacted;

  const emailWhere = and(
    inArray(O.status, [...SENT_STATUSES]),
    q ? or(ilike(O.name, like), ilike(O.company, like), ilike(O.toEmail, like), ilike(O.subject, like)) : gte(O.sentAt, istDayStart(sinceYmd)),
  );
  const contactWhere: SQL | undefined = q
    ? or(ilike(C.company, like), ilike(C.person, like), ilike(C.email, like), ilike(C.notes, like))
    : gte(C.contactedOn, sinceYmd);

  let db: Awaited<ReturnType<typeof getDb>> | null = null;
  let emails: OutboxItem[] = [];
  let contacts: Contact[] = [];
  let blocked = 0;
  let names: Names = new Map();
  try {
    db = await getDb();
    const [emailsResult, contactsResult, blockedRows, namesResult] = await Promise.all([
      db.select().from(O).where(emailWhere).orderBy(desc(sql`coalesce(${O.sentAt}, ${O.updatedAt})`)).limit(300),
      canSeeLeads ? db.select().from(C).where(contactWhere).orderBy(desc(C.contactedOn), desc(C.id)).limit(300) : Promise.resolve([] as Contact[]),
      db.select({ blocked: sql<number>`count(*)::int` }).from(schema.suppression),
      userNames(),
    ]);
    emails = emailsResult;
    contacts = contactsResult;
    blocked = blockedRows[0]?.blocked ?? 0;
    names = namesResult;
  } catch (error) {
    console.error("SentTab database error:", error);
  }

  // Which emails can get a follow-up: the latest email to that person, no draft waiting, no reply/opt-out/bounce.
  const followUpOk = new Set<number>();
  if (canSend && emails.some((e) => e.status === "Sent") && db) {
    try {
      const leadIds = [...new Set(emails.map((r) => r.leadId).filter((x): x is number => Boolean(x)))];
      const addrs = [...new Set(emails.map((r) => normEmail(r.toEmail)).filter(Boolean))];
      const related = await db
        .select({ id: O.id, leadId: O.leadId, toEmail: O.toEmail, status: O.status, type: O.type, sentAt: O.sentAt })
        .from(O)
        .where(or(leadIds.length ? inArray(O.leadId, leadIds) : undefined, addrs.length ? inArray(sql`lower(${O.toEmail})`, addrs) : undefined));
      for (const r of emails) {
        if (r.status !== "Sent") continue;
        const email = normEmail(r.toEmail);
        const mine = related.filter((x) => (r.leadId && x.leadId === r.leadId) || normEmail(x.toEmail) === email);
        if (mine.some((x) => ["Drafted", "Replied", "Opted out", "Bounced"].includes(x.status))) continue;
        const sent = mine.filter((x) => (SENT_STATUSES as readonly string[]).includes(x.status));
        const latest = sent.reduce<(typeof sent)[number] | null>((a, x) => (!a || (x.sentAt?.getTime() ?? 0) > (a.sentAt?.getTime() ?? 0) ? x : a), null);
        if (latest?.id === r.id && nextFollowUp(sent.map((x) => x.type))) followUpOk.add(r.id);
      }
    } catch (error) {
      console.error("SentTab follow-up calculation error:", error);
    }
  }

  // An email's Contacted row (added when it was sent) would show the same thing twice.
  const emailLeads = new Set(emails.map((e) => e.leadId).filter(Boolean));
  const emailAddrs = new Set(emails.map((e) => normEmail(e.toEmail)));
  const shown = contacts.filter((c) => !(c.channel.toLowerCase().includes("email") && ((c.leadId && emailLeads.has(c.leadId)) || (c.email && emailAddrs.has(normEmail(c.email))))));
  // Who reached them by hand: the person who moved the lead to Contacted that day, or who added the row.
  let marks = new Map<number, Mark>();
  try {
    marks = await contactedBy([...new Set(shown.map((c) => c.leadId).filter((x): x is number => Boolean(x)))]);
  } catch (error) {
    console.error("SentTab contactedBy error:", error);
  }
  const contactBy = (c: Contact): { by: string; note: string; added: boolean } => {
    if (c.notes.startsWith(ADDED_BY_HAND)) return { by: c.notes.slice(ADDED_BY_HAND.length).trim(), note: "", added: true };
    const m = c.leadId ? marks.get(c.leadId) : undefined;
    return { by: m && Math.abs(daysBetween(toYmd(m.at), c.contactedOn)) <= 1 ? m.actor : "", note: c.notes, added: false };
  };

  const rows: Entry[] = [
    ...emails.map((item): Entry => ({ kind: "email", key: `e${item.id}`, at: (item.sentAt ?? item.updatedAt).getTime(), item, followUp: followUpOk.has(item.id), by: item.approvedBy ?? "" })),
    ...shown.map((row): Entry => ({
      kind: "contact",
      key: `c${row.id}`,
      at: row.contactedOn === toYmd(row.createdAt) ? row.createdAt.getTime() : istDayStart(row.contactedOn).getTime() + 12 * 3_600_000,
      row,
      ...contactBy(row),
    })),
  ].sort((a, b) => b.at - a.at);

  const since = await openTrackingSince();
  const opens = openStats(emails.filter((e) => e.status !== "Draft"), since);

  return (
    <>
      <Toolbar switcher={switcher}>
        <FilterBar action="/reach-out" hidden={{ tab: "sent" }} clearHref="/reach-out?tab=sent" filtered={Boolean(q)} className="mb-0!">
          <Input name="q" type="search" defaultValue={q} placeholder="Search everyone ever reached" maxLength={100} size={30} aria-label="Search everyone ever reached" />
        </FilterBar>
        {canEdit ? <AddContactButton /> : null}
        {canSeeLeads ? (
          <ButtonLink href="/leads/never-email" variant="ghost">
            Never-email list ({fmtNum(blocked)})
          </ButtonLink>
        ) : null}
      </Toolbar>
      {notice}

      <Card className="overflow-hidden">
        <CardHeader
          title={q ? `Matching “${q}”` : `Last ${DAYS} days`}
          description={q ? "Any date." : "Everyone reached, by email or by hand. Older ones: search, or open the lead."}
          actions={
            rows.length ? (
              <span className="text-[13px] text-muted">
                {fmtNum(rows.length)} reached
                {opens.tracked ? ` · ${fmtNum(opens.opened)} of ${fmtNum(opens.tracked)} tracked emails opened (${opens.rate}%)` : ""}
              </span>
            ) : undefined
          }
        />
        {rows.length ? (
          <div className="divide-y divide-line/70 border-t border-line">
            <ShowMore initial={12} noun="more">
              {rows.map((r) =>
                r.kind === "email" ? (
                  <EmailRow key={r.key} item={r.item} by={byOf(r.by, names, me)} followUp={r.followUp} canSend={canSend} since={since} />
                ) : (
                  <ContactRow key={r.key} row={r.row} by={byOf(r.by, names, me)} note={r.note} added={r.added} canEdit={canEdit} />
                ),
              )}
            </ShowMore>
          </div>
        ) : (
          <div className="border-t border-line">
            <EmptyState title={q ? "Nobody matches that" : `Nobody reached in the last ${DAYS} days`}>
              {q ? "Try a company, a name or an email address." : "Emails you send and DMs you mark Done show up here."}
            </EmptyState>
          </div>
        )}
      </Card>
    </>
  );
}

function byOf(actor: string, names: Names, me: string): By {
  return { name: personName(actor, names), label: who(actor, names, me) };
}

/** One row: avatar of who did it, who was reached and how, then the outcome column. */
function SentRow({ by, who: person, how, what, when, did, right }: { by: By; who: ReactNode; how: string; what: string; when: string; did: string; right: ReactNode }) {
  const byText = by.label ? `${did} ${by.label === "You" ? "you" : by.label}` : "";
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-2.5 px-5 py-3.5 hover:bg-cream/40">
      <div className="flex min-w-0 flex-1 basis-[280px] gap-3">
        {by.name ? (
          <Avatar name={by.name} size="sm" className="mt-0.5" title={byText.charAt(0).toUpperCase() + byText.slice(1)} />
        ) : (
          <span aria-hidden className="mt-0.5 h-6 w-6 shrink-0" />
        )}
        <div className="min-w-0">
          <p className="text-[14px]">{person}</p>
          <p className="mt-0.5 text-[13px] text-ink-2">
            {how}
            {what ? <span className="text-muted"> · {what}</span> : null}
          </p>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {when}
            {byText ? ` · ${byText}` : ""}
          </p>
        </div>
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 pl-9 sm:w-[380px] sm:pl-0">{right}</div>
    </div>
  );
}

function Who({ name, company, email, href }: { name: string; company: string; email?: string; href: string | null }) {
  const main = name || company || email || "Someone";
  return (
    <>
      {href ? (
        <Link href={href} className="-my-1 inline-block py-1 font-semibold text-ink hover:underline">
          {main}
        </Link>
      ) : (
        <span className="font-semibold text-ink">{main}</span>
      )}
      {name && company ? <span className="text-muted"> · {company}</span> : null}
      {email && email !== main ? <span className="block text-[12.5px] break-all text-muted">{email}</span> : null}
    </>
  );
}

function EmailRow({ item, by, followUp, canSend, since }: { item: OutboxItem; by: By; followUp: boolean; canSend: boolean; since: Date | null }) {
  const id = <input type="hidden" name="id" value={item.id} />;
  const more = item.status === "Sent" || item.status === "Replied";
  return (
    <SentRow
      by={by}
      who={<Who name={item.name} company={item.company} email={item.toEmail} href={leadHref(item.side, item.leadId)} />}
      how={item.type === "First email" ? "Email" : `Email, ${item.type.toLowerCase()}`}
      what={`“${truncate(item.subject, 70)}”`}
      when={item.sentAt ? fmtDateTime(item.sentAt) : fmtDate(item.updatedAt)}
      did="sent by"
      right={
        <>
          <StatusPill status={emailOutcome(item.status)} />
          {isTracked(item, since) ? (
            <span
              className={item.openCount ? "text-[12.5px] font-medium text-ink-2" : "text-[12.5px] text-muted"}
              title="Opens are a rough signal: some mail apps load every email on their own, others block the check. A reply is the real proof."
            >
              {openLabel(item, since)}
            </span>
          ) : null}
          {canSend && item.status === "Sent" ? (
            <form action={markReplied}>
              {id}
              <SubmitButton variant="outline" size="sm" pendingText="Saving…">
                They replied
              </SubmitButton>
            </form>
          ) : null}
          {canSend && followUp ? (
            <form action={writeFollowUp}>
              {id}
              <SubmitButton variant="outline" size="sm" pendingText="Drafting…" title="Start a follow-up email in the Email tab">
                Follow up
              </SubmitButton>
            </form>
          ) : null}
          {canSend && more ? (
            <details className="group">
              <summary className={buttonClass("ghost", "sm", "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
                <span className="group-open:hidden">More</span>
                <span className="hidden group-open:inline">Less</span>
              </summary>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {item.status === "Sent" ? (
                  <form action={markBounced}>
                    {id}
                    <ConfirmSubmit label="Bounced" question="Never email this address again?" confirmLabel="Yes, bounced" variant="outline" />
                  </form>
                ) : null}
                <form action={markOptedOut}>
                  {id}
                  <ConfirmSubmit label="Opted out" question="They asked us to stop?" confirmLabel="Yes, opted out" variant="outline" />
                </form>
              </div>
            </details>
          ) : null}
        </>
      }
    />
  );
}

function ContactRow({ row, by, note, added, canEdit }: { row: Contact; by: By; note: string; added: boolean; canEdit: boolean }) {
  const options = (CONTACT_OUTCOMES as readonly string[]).includes(row.outcome) ? CONTACT_OUTCOMES : [...CONTACT_OUTCOMES, row.outcome];
  const sameDay = row.contactedOn === toYmd(row.createdAt);
  return (
    <SentRow
      by={by}
      who={<Who name={row.person} company={row.company} email={row.email} href={leadHref(row.side, row.leadId)} />}
      how={row.channel || "By hand"}
      what={note ? truncate(note, 70) : ""}
      when={sameDay ? fmtDateTime(row.createdAt) : fmtDate(row.contactedOn)}
      did={added ? "added by hand by" : "by"}
      right={
        canEdit ? (
          <AutoSelect action={setContactOutcome} fields={{ id: row.id }} name="outcome" value={row.outcome} options={options} label="What happened" className="w-[160px]" />
        ) : (
          <StatusPill status={row.outcome} />
        )
      }
    />
  );
}
