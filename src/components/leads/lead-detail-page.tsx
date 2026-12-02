/**
 * /leads/[id]: one lead on one screen.
 * Left: who they are, what they need, their post, the public reply, the timeline.
 * Right: what to do next: status, how we reach them, next step, archive.
 * Every field stays editable inside the folded "Edit details" section.
 */
import { isTracked, openLabel, openTrackingSince } from "@/lib/opens";
import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import { Archive, ArrowRight, Ban, Check, ChevronLeft, ExternalLink, Mail, MessageSquare, Pencil, Phone, Plus, Reply, StickyNote, UserRound, type LucideIcon } from "lucide-react";
import { getDb, schema } from "@/db";
import type { Lead, LeadEvent, PlaybookRow } from "@/db/schema";
import { can, type CurrentUser } from "@/lib/auth";
import { fmtAgo, fmtDate, fmtDateTime, todayIST } from "@/lib/dates";
import { normEmail, toHref, truncate } from "@/lib/format";
import { suppressionReason } from "@/lib/leads";
import { REACH_OUT_METHODS, reachOutMethod } from "@/lib/reach-out-shared";
import { replyText } from "@/lib/reply-draft";
import { leadTier, scoreLabel, scoreReason, tierHint } from "@/lib/score-words";
import { RenameLead } from "./rename-lead";
import { CLIENT_STATUSES } from "@/lib/vocab";
import { CopyButton } from "@/components/brief/copy-button";
import {
  Badge,
  ButtonLink,
  Card,
  CardBody,
  CardHeader,
  ExtLink,
  Input,
  KeyValue,
  Notice,
  ScorePill,
  ShowMore,
  StatusPill,
  SubmitButton,
  Table,
  TD,
  TH,
  THead,
  TR,
  Textarea,
  buttonClass,
} from "@/components/ui";
import { addNoteAction, setNextStepAction, setStatusAction, toggleArchiveAction, updateLeadAction } from "./actions";
import { ActionForm } from "./action-form";
import { AutoSubmitSelect } from "./auto-submit";
import { EmailStatus, NextStep, ReachOutBadge } from "./bits";
import { loadSourceOptions } from "./data";
import { DraftEmailButton, NeverEmailButton } from "./detail-modals";
import { leadFieldSpecs } from "./fields";
import { LeadFields, type LeadFormValues } from "./lead-fields";
import { parseId } from "./parse";
import { markReachedOutAction, setReachOutAction } from "./reach-actions";
import { QUICK_STATUSES, SIDE_PATH } from "./side";
import { actorOf, teammates, type Teammate } from "@/lib/people";
import { OwnerPicker } from "./owner";

const SENT = ["Sent", "Replied", "Bounced", "Opted out"];
/** Statuses that still need the first reach-out (mirrors TO_REACH_STATUSES in lib/reach-out). */
const TO_REACH = ["New", "MQL"];

async function loadDetail(id: number) {
  const db = await getDb();
  const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, id) });
  // Only first-side (client) leads have a page.
  if (!lead || lead.side !== "client") return null;
  const email = normEmail(lead.email);
  // Same matching as the never-pitch-twice check: email or company.
  const company = lead.company.trim().toLowerCase();
  const contactedConds = [eq(schema.contacted.leadId, id)];
  if (email) contactedConds.push(eq(sql`lower(${schema.contacted.email})`, email));
  if (company) contactedConds.push(eq(sql`lower(${schema.contacted.company})`, company));

  const [events, emails, contacts, closeRow, leadTypeRow, suppressed, sourceOptions, team] = await Promise.all([
    db.select().from(schema.leadEvents).where(eq(schema.leadEvents.leadId, id)).orderBy(desc(schema.leadEvents.createdAt), desc(schema.leadEvents.id)).limit(200),
    db
      .select()
      .from(schema.outbox)
      .where(email ? or(eq(schema.outbox.leadId, id), eq(sql`lower(${schema.outbox.toEmail})`, email)) : eq(schema.outbox.leadId, id))
      .orderBy(desc(schema.outbox.createdAt))
      .limit(50),
    db
      .select()
      .from(schema.contacted)
      .where(or(...contactedConds))
      .orderBy(desc(schema.contacted.contactedOn), desc(schema.contacted.id))
      .limit(50),
    db.query.playbook.findFirst({ where: eq(schema.playbook.kind, "close"), orderBy: [asc(schema.playbook.sortOrder), asc(schema.playbook.id)] }),
    lead.painPoint
      ? db.query.playbook.findFirst({ where: and(eq(schema.playbook.kind, "lead_type"), eq(schema.playbook.title, lead.painPoint)) })
      : Promise.resolve(undefined),
    suppressionReason({ email: lead.email, website: lead.website, company: lead.company }),
    loadSourceOptions(),
    teammates(),
  ]);
  return { lead, events, emails, contacts, closeRow, leadTypeRow, suppressed, sourceOptions, team, today: todayIST() };
}

/* ------------------------------------------------------------------ */

/** "You", a teammate's first name, Claude, or the post check. */
function actorLabel(actor: string, me: string, team: Teammate[]): string {
  if (actor.toLowerCase() === me.toLowerCase()) return "You";
  if (actor === "listener") return "Post check";
  if (actor.startsWith("listener:")) return `Post check (${actor.slice(9)})`;
  return actorOf(actor, team).name;
}

function addedByLabel(addedBy: string, creator: string | null, me: string, team: Teammate[]): string {
  if (addedBy === "manual") return creator ? `by ${actorLabel(creator, me, team)}` : "by hand";
  if (addedBy === "claude") return "by Claude";
  if (addedBy.startsWith("listener")) return "by the post check";
  return `by ${addedBy}`;
}

/** "Owner: Sam." → "Sam is on it". */
function ownerLine(body: string): string {
  const who = /^Owner:\s*(.+?)\.?$/i.exec(body.trim())?.[1];
  return who ? `${who} is on it.` : "Nobody is on it now.";
}

const EVENT_LOOK: Record<string, { icon: LucideIcon; label: string }> = {
  created: { icon: Plus, label: "Added" },
  status: { icon: ArrowRight, label: "Status" },
  note: { icon: StickyNote, label: "Note" },
  email_sent: { icon: Mail, label: "Email sent" },
  reply: { icon: Reply, label: "Reply" },
  call: { icon: Phone, label: "Call" },
  edit: { icon: Pencil, label: "Edited" },
  owner: { icon: UserRound, label: "Owner" },
};

function Timeline({ events, me, team }: { events: LeadEvent[]; me: string; team: Teammate[] }) {
  if (!events.length) return <p className="text-[13.5px] text-muted">Nothing on the timeline yet.</p>;
  return (
    <div role="list" className="space-y-4">
      <ShowMore initial={6} noun="older" toggleClassName="-ml-3">
        {events.map((e) => {
          const look = EVENT_LOOK[e.type] ?? { icon: MessageSquare, label: e.type };
          const Icon = look.icon;
          return (
            <div role="listitem" key={e.id} className="flex gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-cream text-ink-2">
                <Icon size={14} aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[13.5px]">
                  <span className="font-semibold text-ink">{look.label}</span>
                  {e.type === "status" && e.fromStatus ? (
                    <>
                      <StatusPill status={e.fromStatus} />
                      <ArrowRight size={13} className="text-muted" aria-label="to" />
                    </>
                  ) : null}
                  {e.toStatus && (e.type === "status" || e.type === "created") ? <StatusPill status={e.toStatus} /> : null}
                </div>
                {e.body ? <p className="mt-0.5 whitespace-pre-wrap break-words text-[13.5px] text-ink-2">{e.type === "owner" ? ownerLine(e.body) : e.body}</p> : null}
                <p className="mt-0.5 text-[12px] text-muted">
                  {actorLabel(e.actor, me, team)} · {fmtDateTime(e.createdAt)}
                </p>
              </div>
            </div>
          );
        })}
      </ShowMore>
    </div>
  );
}

function nextEmailType(lead: Lead, emails: { type: string; status: string }[]): string {
  if (lead.status === "Replied") return "Reply";
  const order = ["First email", "Follow-up 1", "Follow-up 2"];
  const sent = emails.filter((e) => SENT.includes(e.status)).map((e) => order.indexOf(e.type));
  const top = sent.length ? Math.max(...sent) : -1;
  return order[Math.min(top + 1, 2)];
}

function formValues(lead: Lead): LeadFormValues {
  const out: LeadFormValues = {};
  for (const f of leadFieldSpecs()) {
    const v = (lead as Record<string, unknown>)[f.key];
    out[f.key] = v === null || v === undefined ? "" : String(v);
  }
  return out;
}

/** A small label above a value in the side column. */
function Small({ children }: { children: ReactNode }) {
  return <p className="text-[12.5px] font-medium text-muted">{children}</p>;
}

function WritingHelp({ leadTypeRow, closeRow }: { leadTypeRow?: PlaybookRow; closeRow?: PlaybookRow }) {
  if (!leadTypeRow && !closeRow) return null;
  return (
    <details className="group rounded-[12px] border border-line bg-cream/40">
      <summary className="cursor-pointer list-none px-4 py-3 text-[13.5px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
        Writing help{leadTypeRow ? `: ${leadTypeRow.title}` : ""}
        <span className="ml-2 font-medium text-brand-text group-open:hidden">Show</span>
      </summary>
      <div className="space-y-4 px-4 pb-4 text-[13.5px] text-ink-2">
        {leadTypeRow ? (
          <KeyValue
            items={[
              { label: "How to spot them", value: leadTypeRow.howToSpot },
              { label: "Their pain", value: leadTypeRow.theirPain },
              { label: "Our answer", value: leadTypeRow.answer },
              { label: "How to say it", value: leadTypeRow.howToSay },
              { label: "Personalise with", value: leadTypeRow.personalise },
            ]}
          />
        ) : null}
        {closeRow ? (
          <div>
            <p className="text-[12.5px] font-medium text-muted">{closeRow.title || "How to close"}</p>
            <p className="mt-1 whitespace-pre-wrap">{closeRow.body}</p>
          </div>
        ) : null}
      </div>
    </details>
  );
}

/* ------------------------------------------------------------------ */

type Part = { label: string; points: number };

/** Why the lead got its tier (the scoring rulebook): the why line, and Fit and Intent points when the rules scored it. */
function ScoreBreakdown({ lead }: { lead: Lead }) {
  const tier = leadTier(lead);
  const f = (lead.facts ?? null) as { fitParts?: Part[]; intentParts?: Part[]; serviceAsked?: string } | null;
  const fitParts = Array.isArray(f?.fitParts) ? f!.fitParts : [];
  const intentParts = Array.isArray(f?.intentParts) ? f!.intentParts : [];
  const head = `${scoreLabel(lead)}: ${tierHint(tier)}.`;
  if (!fitParts.length && !intentParts.length) {
    return (
      <p className="text-[13px] text-muted">
        {head} {scoreReason(lead.fit, lead.signal, "client")}.
      </p>
    );
  }
  const list = (title: string, points: number, parts: Part[]) => (
    <div className="min-w-0">
      <p className="text-[12.5px] font-semibold text-ink-2">
        {title} <span className="font-normal text-muted tabular-nums">{points}/100</span>
      </p>
      <ul className="mt-0.5 space-y-0.5 text-[12.5px] text-ink-2">
        {parts.map((p, i) => (
          <li key={i} className="flex justify-between gap-3">
            <span className="min-w-0 truncate">{p.label}</span>
            <span className={p.points < 0 ? "text-bad tabular-nums" : "text-muted tabular-nums"}>{p.points > 0 ? `+${p.points}` : p.points}</span>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <div className="rounded-lg border border-line/70 bg-cream/60 px-3 py-2.5">
      <p className="text-[13px] text-ink">{head}</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {list("Fit", lead.fitPoints, fitParts)}
        {list("Intent", lead.intentPoints, intentParts)}
      </div>
      <p className="mt-2 text-[12px] text-muted">Fit A is 75+, B 55+, C 35+. Intent 1 is 65+, 2 is 40+, 3 is 20+. Facts count only with a quote from the post.</p>
    </div>
  );
}

export async function LeadDetailPage({ rawId, user }: { rawId: string; user: CurrentUser }) {
  const id = parseId(rawId);
  if (!id) notFound();
  const data = await loadDetail(id);
  if (!data) notFound();
  const { lead, events, emails, contacts, closeRow, leadTypeRow, suppressed, sourceOptions, team, today } = data;
  const openSince = await openTrackingSince();
  const creator = [...events].reverse().find((e) => e.type === "created")?.actor ?? null;

  const canEdit = can(user, "leads.edit");
  const canDraft = can(user, "outbox.send");
  const title = lead.label || lead.name || lead.company || `Lead #${lead.id}`;
  const method = reachOutMethod(lead);
  const toReach = TO_REACH.includes(lead.status) && !lead.archived;
  const postLink = toHref(lead.signalLink);
  const website = toHref(lead.website);
  const suppressTarget = normEmail(lead.email) ? `the email ${normEmail(lead.email)}` : lead.company ? `the company ${lead.company}` : "";
  const statusOptions = (CLIENT_STATUSES as readonly string[]).includes(lead.status) ? CLIENT_STATUSES : [lead.status, ...CLIENT_STATUSES];
  const subLine = [lead.role, lead.city].filter(Boolean);
  const longPost = lead.signalText.length > 600;

  return (
    <>
      <Link href={SIDE_PATH.client} className="mb-3 inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink">
        <ChevronLeft size={15} aria-hidden />
        Leads
      </Link>

      {/* Header: who they are on the left, the lead's own actions on the right */}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
        {/* The team's name (or the person) as the title, with the pencil right beside it; who they are goes underneath. */}
        <div className="flex items-center gap-1">
          <h1 className="min-w-0 font-display text-[24px] leading-[1.15] font-semibold tracking-[-0.02em] break-words text-ink sm:text-[26px]">{title}</h1>
          {canEdit ? <RenameLead leadId={lead.id} label={lead.label} placeholder={title} /> : null}
        </div>
        {(() => {
          const who = lead.label ? [lead.name, lead.company].filter(Boolean).join(" · ") : lead.name && lead.company ? lead.company : "";
          return who ? <p className="mt-0.5 text-[15px] font-medium text-ink-2">{who}</p> : null;
        })()}
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[14px] text-muted">
          {subLine.length ? <span>{subLine.join(" · ")}</span> : null}
          {website ? <ExtLink href={website} className="text-[14px]" /> : null}
          <span>
            Added {fmtAgo(lead.createdAt)} {addedByLabel(lead.addedBy, creator, user.email, team)}
          </span>
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <ScorePill score={lead.score} fit={lead.fit} signal={lead.signal} tier={lead.tier} track={lead.track} />
          <StatusPill status={lead.status} />
          <ReachOutBadge lead={lead} />
          {lead.source ? <Badge>{lead.source}</Badge> : null}
          {lead.archived ? <Badge tone="idle">Archived</Badge> : null}
        </div>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <form action={toggleArchiveAction}>
              <input type="hidden" name="leadId" value={lead.id} />
              <SubmitButton variant="ghost" pendingText="Saving…" title={lead.archived ? "Bring it back into the lists" : "Hide it from the lists and the board. Nothing is deleted."}>
                <Archive size={15} aria-hidden />
                {lead.archived ? "Unarchive" : "Archive"}
              </SubmitButton>
            </form>
            {suppressed ? (
              <ButtonLink href="/leads/never-email" variant="ghost">
                <Ban size={15} aria-hidden />
                On the never-email list
              </ButtonLink>
            ) : suppressTarget ? (
              <NeverEmailButton leadId={lead.id} target={suppressTarget} />
            ) : null}
          </div>
        ) : null}
      </div>

      {suppressed ? (
        <Notice tone="bad" title="On the never-email list" className="mb-5">
          {suppressed}. Reach out won&apos;t send to them.
        </Notice>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Left: the lead */}
        <div className="min-w-0 space-y-5">
          <Card>
            <CardHeader title="What they need" />
            <CardBody className="space-y-3">
              {lead.domain || lead.painPoint || lead.tone ? (
                <div className="flex flex-wrap gap-1.5">
                  {lead.domain ? <Badge tone="brand">{lead.domain}</Badge> : null}
                  {lead.painPoint ? <Badge title="Lead type, set by Claude">Lead type: {lead.painPoint}</Badge> : null}
                  {lead.tone ? <Badge>Tone: {lead.tone}</Badge> : null}
                </div>
              ) : null}
              {lead.aiSummary ? (
                <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-ink">{lead.aiSummary}</p>
              ) : (
                <p className="text-[13.5px] text-muted">No summary yet. Claude writes one when it checks a lead.</p>
              )}
              <ScoreBreakdown lead={lead} />
              {lead.notes ? (
                <div className="border-t border-line/70 pt-3">
                  <Small>Notes</Small>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-[14px] text-ink">{lead.notes}</p>
                </div>
              ) : null}
            </CardBody>
          </Card>

          {lead.signalText || postLink ? (
            <Card>
              <CardHeader
                title="Their post"
                description={[lead.signalType, lead.signalDate ? `posted ${fmtDate(lead.signalDate)}` : ""].filter(Boolean).join(", ") || undefined}
                actions={
                  postLink ? (
                    <a href={postLink} target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "sm")}>
                      Open the post
                      <ExternalLink size={13} aria-hidden />
                    </a>
                  ) : null
                }
              />
              {lead.signalText ? (
                <CardBody>
                  <blockquote className="rounded-[12px] border border-line bg-cream/60 px-4 py-3 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words text-ink-2">
                    {longPost ? truncate(lead.signalText, 600) : lead.signalText}
                  </blockquote>
                  {longPost ? (
                    <details className="group mt-2">
                      <summary className="cursor-pointer list-none text-[13px] font-medium text-brand-text [&::-webkit-details-marker]:hidden">
                        <span className="group-open:hidden">Read the whole post</span>
                        <span className="hidden group-open:inline">The whole post</span>
                      </summary>
                      <p className="mt-2 rounded-[12px] border border-line px-4 py-3 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words text-ink-2">{lead.signalText}</p>
                    </details>
                  ) : null}
                </CardBody>
              ) : null}
            </Card>
          ) : null}

          {lead.replyDraft ? (
            <Card>
              <CardHeader
                title="Public reply to their post"
                description="Drafted by Claude. Nothing is posted for you: copy it, open the post and post it yourself."
                actions={
                  <>
                    <CopyButton text={replyText(lead.replyDraft)} label="Copy reply" />
                    {postLink ? (
                      <a href={postLink} target="_blank" rel="noopener noreferrer" className={buttonClass("ghost", "sm")}>
                        Open the post
                      </a>
                    ) : null}
                  </>
                }
              />
              <CardBody>
                <p className="rounded-[12px] border border-line bg-cream/60 px-4 py-3 text-[14px] leading-relaxed whitespace-pre-wrap break-words text-ink">{lead.replyDraft}</p>
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Timeline" description="Status changes, notes, emails and replies, newest first." />
            <CardBody className="space-y-5">
              {canEdit ? (
                <form action={addNoteAction} className="flex flex-col gap-2 sm:flex-row sm:items-start">
                  <input type="hidden" name="leadId" value={lead.id} />
                  <label htmlFor={`note-${lead.id}`} className="sr-only">
                    Add a note
                  </label>
                  <Textarea id={`note-${lead.id}`} name="body" rows={1} maxLength={5000} required placeholder="Add a note: what they said, what's next…" className="min-h-10 flex-1" />
                  <SubmitButton variant="outline" pendingText="Adding…">
                    Add note
                  </SubmitButton>
                </form>
              ) : null}
              <Timeline events={events} me={user.email} team={team} />
            </CardBody>
          </Card>

          {emails.length || contacts.length ? (
            <Card className="overflow-hidden">
              <CardHeader title="Emails and contact history" description="Drafts and sent emails, and every time we reached out on any channel." />
              {emails.length ? (
                <Table>
                  <THead>
                    <tr>
                      <TH>Type</TH>
                      <TH>Subject</TH>
                      <TH>Status</TH>
                      <TH>Date</TH>
                    </tr>
                  </THead>
                  <tbody>
                    {emails.map((e) => (
                      <TR key={e.id}>
                        <TD className="whitespace-nowrap">{e.type}</TD>
                        <TD className="min-w-[180px]">
                          <Link href="/reach-out" className="text-ink underline-offset-2 hover:text-brand-text hover:underline">
                            {e.subject || "(no subject)"}
                          </Link>
                          <div className="text-[12px] text-muted">to {e.toEmail}</div>
                        </TD>
                        <TD>
                          <StatusPill status={e.status} />
                          {isTracked(e, openSince) ? <div className={e.openCount ? "mt-1 text-[12px] font-medium text-ink-2" : "mt-1 text-[12px] text-muted"}>{openLabel(e, openSince)}</div> : null}
                        </TD>
                        <TD className="whitespace-nowrap text-muted">{e.sentAt ? `Sent ${fmtDate(e.sentAt)}` : `Drafted ${fmtDate(e.draftedOn)}`}</TD>
                      </TR>
                    ))}
                  </tbody>
                </Table>
              ) : null}
              {contacts.length ? (
                <div className={emails.length ? "border-t border-line" : undefined}>
                  <Table>
                    <THead>
                      <tr>
                        <TH>Reached out</TH>
                        <TH>How</TH>
                        <TH>Outcome</TH>
                        <TH>Notes</TH>
                      </tr>
                    </THead>
                    <tbody>
                      {contacts.map((c) => (
                        <TR key={c.id}>
                          <TD className="whitespace-nowrap">{fmtDate(c.contactedOn)}</TD>
                          <TD className="whitespace-nowrap">{c.channel || "–"}</TD>
                          <TD>
                            <StatusPill status={c.outcome} />
                          </TD>
                          <TD className="min-w-[160px] whitespace-pre-wrap text-ink-2">{c.notes || "–"}</TD>
                        </TR>
                      ))}
                    </tbody>
                  </Table>
                </div>
              ) : null}
            </Card>
          ) : null}

          {canEdit ? (
            <Card>
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-5 py-4 [&::-webkit-details-marker]:hidden">
                  <span>
                    <span className="block font-display text-[16.5px] font-semibold text-ink">Edit details</span>
                    <span className="block text-[13px] text-muted">Name, company, email, the post, the score and notes.</span>
                  </span>
                  <span className={buttonClass("outline", "sm")}>
                    <span className="inline-flex items-center gap-1.5 group-open:hidden">
                      <Pencil size={14} aria-hidden />
                      Edit
                    </span>
                    <span className="hidden group-open:inline">Close</span>
                  </span>
                </summary>
                <CardBody>
                  <ActionForm action={updateLeadAction} submitLabel="Save changes">
                    <input type="hidden" name="leadId" value={lead.id} />
                    <LeadFields values={formValues(lead)} sourceOptions={sourceOptions} idPrefix={`edit-${lead.id}`} />
                    <div className="mt-4 space-y-1.5">
                      <label htmlFor={`edit-${lead.id}-why`} className="text-[13px] font-medium text-ink">
                        Why the change? <span className="font-normal text-muted">(optional)</span>
                      </label>
                      <Input id={`edit-${lead.id}-why`} name="why" maxLength={300} placeholder="e.g. Recruiter for an unnamed client, not the company itself" />
                      <p className="text-[12.5px] text-muted">If you change the score or the domain, the next daily lead run studies it and teaches the post check.</p>
                    </div>
                    <p className="mt-4 text-[12.5px] text-muted">The score is fit + signal, worked out when you save. Status, how we reach them and the next step are on the right.</p>
                  </ActionForm>
                </CardBody>
              </details>
            </Card>
          ) : null}
        </div>

        {/* Right: what to do (first on phones) */}
        <div className="order-first min-w-0 space-y-4 lg:order-none">
          {/* One panel for who's on it and the status (like Linear's properties panel). */}
          <Card>
            <CardBody className="space-y-2.5 pt-4">
              <Small>Who&apos;s on it</Small>
              <OwnerPicker leadId={lead.id} ownerId={lead.ownerUserId} team={team} meId={user.id} canEdit={canEdit} />
            </CardBody>
            <CardBody className="space-y-3 border-t border-line/70 pt-4">
              <div className="flex items-center justify-between gap-2">
                <Small>Status</Small>
                <span className="text-[12.5px] text-muted">
                  {lead.contactedOn ? `Contacted ${fmtDate(lead.contactedOn)}` : null}
                  {lead.wonOn ? ` · started ${fmtDate(lead.wonOn)}` : null}
                </span>
              </div>
              {canEdit ? (
                <>
                  <AutoSubmitSelect
                    key={lead.status}
                    action={setStatusAction}
                    hidden={{ leadId: lead.id }}
                    name="status"
                    options={statusOptions}
                    defaultValue={lead.status}
                    label="Status"
                    savedText="Status saved"
                  />
                  <form action={setStatusAction} className="grid grid-cols-2 gap-1.5">
                    <input type="hidden" name="leadId" value={lead.id} />
                    {QUICK_STATUSES.client.map((q) => (
                      <button key={q.status} type="submit" name="quick" value={q.status} disabled={q.status === lead.status} className={buttonClass("outline", "sm", "w-full")}>
                        {q.label}
                      </button>
                    ))}
                  </form>
                </>
              ) : (
                <StatusPill status={lead.status} />
              )}
            </CardBody>
          </Card>

          <Card>
            <CardBody className="space-y-3 pt-4">
              <div className="flex items-center justify-between gap-2">
                <Small>How we reach them</Small>
                {canEdit ? null : <ReachOutBadge lead={lead} />}
              </div>
              {canEdit ? (
                <AutoSubmitSelect
                  key={method}
                  action={setReachOutAction}
                  hidden={{ leadId: lead.id }}
                  name="method"
                  options={REACH_OUT_METHODS}
                  defaultValue={method}
                  label="How we reach them"
                  savedText="Reach-out method saved"
                />
              ) : null}
              <div className="text-[13.5px]">
                {lead.email ? (
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="break-all text-ink">{lead.email}</span>
                    <EmailStatus status={lead.emailStatus} />
                  </p>
                ) : (
                  <p className="text-muted">No email yet.</p>
                )}
              </div>
              {(canDraft && lead.email) || (canEdit && toReach && method !== "Email") ? (
                <div className="flex flex-wrap gap-2">
                  {canEdit && toReach && method !== "Email" ? (
                    <form action={markReachedOutAction}>
                      <input type="hidden" name="leadId" value={lead.id} />
                      <SubmitButton size="sm" pendingText="Saving…">
                        <Check size={14} aria-hidden />
                        Mark reached out
                      </SubmitButton>
                    </form>
                  ) : null}
                  {canDraft && lead.email ? (
                    <DraftEmailButton
                      leadId={lead.id}
                      to={lead.email}
                      defaultType={nextEmailType(lead, emails)}
                      variant={toReach && method === "Email" ? "primary" : "outline"}
                      help={<WritingHelp leadTypeRow={leadTypeRow} closeRow={closeRow} />}
                    />
                  ) : null}
                </div>
              ) : null}
              {canEdit && toReach && method !== "Email" ? (
                <p className="text-[12.5px] text-muted">“Done” moves them to Contacted and sets a follow-up in 4 days.</p>
              ) : null}
              {canEdit && method === "Email" && !lead.email ? (
                <p className="text-[12.5px] text-muted">Add their email in Edit details, or pick another way to reach them.</p>
              ) : null}
            </CardBody>
          </Card>

          <Card>
            <CardBody className="space-y-2.5 pt-4">
              <div className="flex items-center justify-between gap-2">
                <Small>Next step</Small>
                {canEdit && lead.nextDate ? <NextStep status={lead.status} nextStep="" nextDate={lead.nextDate} today={today} compact /> : null}
              </div>
              {!canEdit ? <NextStep status={lead.status} nextStep={lead.nextStep} nextDate={lead.nextDate} today={today} /> : null}
              {canEdit ? (
                <form action={setNextStepAction} key={`${lead.nextStep}|${lead.nextDate}`} className="space-y-2">
                  <input type="hidden" name="leadId" value={lead.id} />
                  <Input name="nextStep" defaultValue={lead.nextStep} maxLength={300} placeholder="e.g. Follow up if no reply" aria-label="Next step" />
                  <div className="flex gap-2">
                    <Input name="nextDate" type="date" defaultValue={lead.nextDate ?? ""} aria-label="Next date" className="flex-1" />
                    <SubmitButton variant="outline" pendingText="Saving…">
                      Save
                    </SubmitButton>
                  </div>
                </form>
              ) : null}
            </CardBody>
          </Card>

        </div>
      </div>
    </>
  );
}
