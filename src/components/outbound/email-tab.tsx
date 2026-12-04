/**
 * Reach out → Email: drafts on the left, the open draft on the right, like an
 * email client. Nothing goes out until someone presses Send (by default in their own
 * Gmail: "Open in Gmail", then "I sent it" here).
 *
 * Three people share the queue, so every draft says who started, edited,
 * skipped or sent it, and a draft someone edited in the last few minutes is
 * flagged ("Priya editing") so two people don't work on it at once.
 */
import Link from "next/link";
import clsx from "clsx";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { ReactNode } from "react";
import { getDb, schema } from "@/db";
import type { Lead, OutboxItem } from "@/db/schema";
import { fmtAgo, fmtDate } from "@/lib/dates";
import { env, integrations } from "@/lib/env";
import { fmtNum } from "@/lib/format";
import { SENT_STATUSES } from "@/lib/funnel";
import { sentTodayCount } from "@/lib/outreach";
import { holdersFor, type Holder } from "@/lib/claims";
import { senderFor } from "@/lib/sender";
import { gmailConfigured, gmailConnection } from "@/lib/gmail";
import { syncGmailSoon } from "@/lib/gmail-sync";
import { getSettings } from "@/lib/settings";
import { Badge, ButtonLink, Card, EmptyState, Notice, ScorePill, StatusPill, SubmitButton } from "@/components/ui";
import { backToDrafts, deleteDraft, disconnectGmail, takeOverAction } from "./actions";
import { EDITING_MINUTES, lastEdits, within, type Mark } from "./activity";
import { ConfirmSubmit } from "./confirm-submit";
import { DraftLink, DraftPane, EmailDesk, SendAllButton } from "./email-desk";
import { leadHref, qs } from "./links";
import { userNames, who, whoMid, type Names } from "./people";
import { draftProblems, goneText, verifiedByLead, type Problem } from "./rules";
import { Toolbar } from "./toolbar";

/** "Your Name <you@example.com>" → the address. */
function fromAddress(from: string): string {
  return from.match(/<([^>]+)>/)?.[1] ?? from;
}

/** Who started a draft, when we know: follow-ups started in Reach out ("Follow-up started by …"), or a note "Drafted by …". */
function startedBy(d: OutboxItem): string {
  return d.notes.match(/^(?:Follow-up started|Drafted) by (\S+@\S+)/)?.[1] ?? "";
}

export async function EmailTab({
  me,
  canSend,
  draftId,
  skipped,
  sentId,
  switcher,
  notice,
}: {
  me: string;
  canSend: boolean;
  draftId: number | null;
  /** Show skipped drafts instead of the waiting ones. */
  skipped: boolean;
  /** An email that just went out (for the "Sent to …" line). */
  sentId: number | null;
  switcher: ReactNode;
  notice: ReactNode;
}) {
  const status = skipped ? "Skipped" : "Drafted";
  type Settings = {
    "outreach.dailyCap": number;
    "outreach.sendVia": "gmail" | "resend";
  };
  const fallbackSettings: Settings = { "outreach.dailyCap": 50, "outreach.sendVia": "gmail" };
  let drafts: typeof schema.outbox.$inferSelect[] = [];
  let others = 0;
  let sentToday = 0;
  let settings: Settings = { ...fallbackSettings };
  let justSent: typeof schema.outbox.$inferSelect | undefined = undefined;
  let names = new Map();
  let db: Awaited<ReturnType<typeof getDb>> | null = null;
  try {
    db = await getDb();
    const [draftsResult, [othersResult], sentTodayResult, settingsResult, justSentResult, namesResult] = await Promise.all([
      db
        .select()
        .from(schema.outbox)
        .where(eq(schema.outbox.status, status))
        .orderBy(skipped ? desc(schema.outbox.updatedAt) : desc(schema.outbox.draftedOn), desc(schema.outbox.id))
        .limit(200),
      db
        .select({ others: sql<number>`count(*)::int` })
        .from(schema.outbox)
        .where(eq(schema.outbox.status, skipped ? "Drafted" : "Skipped")),
      sentTodayCount(),
      getSettings(["outreach.dailyCap", "outreach.sendVia"]),
      sentId
        ? db.query.outbox.findFirst({ where: and(eq(schema.outbox.id, sentId), inArray(schema.outbox.status, [...SENT_STATUSES])) })
        : Promise.resolve(undefined),
      userNames(),
    ]);
    drafts = draftsResult;
    others = othersResult.others;
    sentToday = sentTodayResult;
    settings = {
      "outreach.dailyCap": settingsResult["outreach.dailyCap"],
      "outreach.sendVia": settingsResult["outreach.sendVia"] as "gmail" | "resend",
    };
    justSent = justSentResult;
    names = namesResult;
  } catch (error) {
    console.error("EmailTab database error:", error);
  }

  const leadIds = [...new Set(drafts.map((d) => d.leadId).filter((x): x is number => Boolean(x)))];
  let leadRows: Lead[] = [];
  let edits = new Map();
  if (db) {
    try {
      [leadRows, edits] = await Promise.all([
        leadIds.length ? db.select().from(schema.leads).where(inArray(schema.leads.id, leadIds)) : Promise.resolve([] as Lead[]),
        lastEdits(leadIds),
      ]);
    } catch (error) {
      console.error("EmailTab lead fetch error:", error);
    }
  }
  // The claim lock: a teammate's lead can't be sent from here until it's taken over.
  let holders = new Map<number, Holder>();
  try {
    holders = await holdersFor(leadRows, me);
  } catch (error) {
    console.error("EmailTab holdersFor error:", error);
  }
  const holderOf = (d: OutboxItem) => (d.leadId ? holders.get(d.leadId) : undefined);
  const leads = new Map(leadRows.map((l) => [l.id, l]));
  /** The last edit to this draft (made after it was drafted), if any. */
  const editOf = (d: OutboxItem): Mark | undefined => {
    const e = d.leadId ? edits.get(d.leadId) : undefined;
    return e && e.at >= d.createdAt ? e : undefined;
  };
  const editingNow = (d: OutboxItem): Mark | undefined => {
    const e = editOf(d);
    return e && e.actor !== me && within(e.at, EDITING_MINUTES) ? e : undefined;
  };

  const cap = settings["outreach.dailyCap"];
  const room = Math.max(0, cap - sentToday);
  // By default emails go out from each person's own Gmail (setting outreach.sendVia).
  const via: "gmail" | "resend" = settings["outreach.sendVia"] === "resend" ? "resend" : "gmail";
  const emailOn = via === "gmail" || integrations().email.connected;
  const sender = await senderFor(me);
  const from =
    via === "gmail"
      ? sender.address
      : sender.isDefault
        ? fromAddress(env.outreachFrom)
        : `${sender.address}, signed ${sender.first}${sender.title ? `, ${sender.title}` : ""}${sender.booking ? "" : " (uses the default booking link until you add yours on the Team page)"}`;
  const blocked = !canSend
    ? "You can't send emails. Ask an admin."
    : !emailOn
      ? "Sending is off until the Resend key is added in Vercel."
      : room <= 0
        ? `Today's limit of ${cap} is used up. The rest go out tomorrow.`
        : null;
  // Connect Gmail: drafts go straight into their Gmail; sends are marked by themselves.
  const googleReady = via === "gmail" && gmailConfigured();
  const gmail = googleReady && canSend ? await gmailConnection(sender.address) : null;
  if (googleReady && !skipped) syncGmailSoon();
  /** "Opened in Gmail" on a draft: by whom and when (a draft opened but not marked sent yet). */
  const openedOf = (d: OutboxItem) =>
    d.gmailOpenedAt && d.gmailOpenedBy ? { mine: d.gmailOpenedBy.toLowerCase() === me.toLowerCase(), ago: fmtAgo(d.gmailOpenedAt), by: who(d.gmailOpenedBy, names) } : null;

  // An address verified on the lead's page counts here too (Send saves it onto the draft).
  const problems = new Map<number, Problem[]>();
  if (!skipped) {
    for (const d of drafts) {
      const lead = d.leadId ? leads.get(d.leadId) : undefined;
      problems.set(d.id, await draftProblems(verifiedByLead(d, lead) ? { ...d, emailStatus: "Verified" } : d));
    }
  }
  const readyIds = drafts.filter((d) => !problems.get(d.id)?.length && !holderOf(d)).map((d) => d.id);
  const needFix = drafts.filter((d) => problems.get(d.id)?.length).length;

  const found = draftId ? drafts.findIndex((d) => d.id === draftId) : 0;
  const index = Math.max(0, found);
  const open = drafts[index] as OutboxItem | undefined;
  const nextId = drafts[index + 1]?.id ?? drafts[index - 1]?.id ?? null;
  const lead = open?.leadId ? leads.get(open.leadId) : undefined;
  const openProblems = open ? (problems.get(open.id) ?? []) : [];
  // The draft asked for is no longer waiting (someone sent, skipped or deleted it).
  let gone = "";
  try {
    if (!skipped && draftId && found < 0 && draftId !== sentId && db) {
      gone = goneText(await db.query.outbox.findFirst({ where: eq(schema.outbox.id, draftId) }), names, me);
    }
  } catch (error) {
    console.error("EmailTab gone check error:", error);
  }
  const href = (id: number) => `/reach-out${qs({ draft: id, view: skipped ? "skipped" : "" })}`;

  return (
    <EmailDesk>
      <Toolbar switcher={switcher}>
        <span className="text-[13px] text-muted" title={`Daily limit ${cap}. Emails go from ${from}.`}>
          <span className="font-semibold text-ink tabular-nums">
            {fmtNum(sentToday)} of {fmtNum(cap)}
          </span>{" "}
          sent today
        </span>
        {skipped ? (
          <ButtonLink href="/reach-out" variant="outline">
            Back to waiting
          </ButtonLink>
        ) : others ? (
          <ButtonLink href="/reach-out?view=skipped" variant="ghost">
            Skipped ({fmtNum(others)})
          </ButtonLink>
        ) : null}
        {canSend && !skipped && via === "resend" ? <SendAllButton readyIds={readyIds} fromAddress={from} room={room} cap={cap} blocked={blocked} /> : null}
      </Toolbar>
      {notice}
      {via === "gmail" && canSend && !skipped ? <GmailBar ready={googleReady} connection={gmail} address={sender.address} /> : null}

      {justSent ? (
        <Notice tone="ok" className="mb-4">
          {justSent.sentVia === "gmail" ? "Marked as sent" : "Sent"} to {justSent.toEmail}. It&apos;s in the Sent tab.
        </Notice>
      ) : null}
      {gone ? (
        <Notice tone="info" className="mb-4">
          {gone} {open ? "Here's the next one." : ""}
        </Notice>
      ) : null}
      {!emailOn && via === "resend" ? (
        <Notice tone="warn" className="mb-4">
          Sending is off until the Resend key is added in Vercel. Drafts still save.
        </Notice>
      ) : null}

      {!drafts.length ? (
        <Card>
          {skipped ? (
            <EmptyState title="No skipped drafts">Drafts you skip wait here, in case you change your mind.</EmptyState>
          ) : (
            <EmptyState title={justSent ? "All done. No more emails waiting." : "No emails waiting"}>
              Claude drafts emails here for new leads with a verified address. Follow-ups start from the Sent tab.
            </EmptyState>
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(260px,340px)_minmax(0,1fr)]">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-2.5 text-[13px]">
              <span className="font-semibold text-ink">{skipped ? `${drafts.length} skipped` : `${drafts.length} waiting`}</span>
              {!skipped ? (
                <span className="text-muted">
                  {readyIds.length} ready{needFix ? `, ${needFix} to fix` : ""}
                </span>
              ) : null}
            </div>
            <ul className="divide-y divide-line/70 lg:max-h-[calc(100vh-260px)] lg:overflow-y-auto">
              {drafts.map((d) => {
                const on = d.id === open?.id;
                const bad = Boolean(problems.get(d.id)?.length);
                const busyBy = editingNow(d);
                const heldBy = holderOf(d);
                const openedBy = skipped ? null : openedOf(d);
                return (
                  <li key={d.id}>
                    <DraftLink
                      href={href(d.id)}
                      current={on}
                      className={clsx("block border-l-[3px] py-2.5 pr-5 pl-[17px]", on ? "border-brand-ui bg-brand-soft/50" : "border-transparent hover:bg-cream/60")}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate text-[14px] font-semibold text-ink">
                          {d.name || d.toEmail}
                          {d.company ? <span className="font-normal text-muted"> · {d.company}</span> : null}
                        </span>
                        <span className="shrink-0 text-[12px] text-muted">{fmtDate(d.draftedOn)}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[13px] text-ink-2">{d.subject || "(no subject)"}</span>
                      {d.type !== "First email" || bad || busyBy || heldBy || openedBy ? (
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {openedBy ? (
                            <Badge tone="brand" title={`Opened in Gmail ${openedBy.ago}, not marked sent yet`}>
                              {openedBy.mine ? "Opened in Gmail" : `${openedBy.by} opened in Gmail`}
                            </Badge>
                          ) : null}
                          {heldBy ? <Badge tone="warn">{heldBy.name} is on it</Badge> : null}
                          {busyBy ? <Badge tone="warn">{who(busyBy.actor, names)} editing</Badge> : null}
                          {d.type !== "First email" ? <Badge tone="plain">{d.type}</Badge> : null}
                          {bad ? <Badge tone="bad">Needs a fix</Badge> : null}
                        </span>
                      ) : null}
                    </DraftLink>
                  </li>
                );
              })}
            </ul>
          </Card>

          {open ? (
            <Card className="min-w-0">
              <div className="border-b border-line px-5 py-3.5">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {leadHref(open.side, open.leadId) ? (
                    <Link href={leadHref(open.side, open.leadId) as string} className="font-display text-[17px] font-semibold text-ink hover:underline">
                      {open.name || open.toEmail}
                    </Link>
                  ) : (
                    <span className="font-display text-[17px] font-semibold text-ink">{open.name || open.toEmail}</span>
                  )}
                  {open.company ? <span className="text-[14px] text-muted">{open.company}</span> : null}
                  {lead ? <ScorePill score={lead.score} fit={lead.fit} signal={lead.signal} tier={lead.tier} track={lead.track} /> : null}
                </p>
                {lead?.aiSummary ? (
                  <p className="mt-0.5 line-clamp-1 text-[13px] text-ink-2" title={lead.aiSummary}>
                    {lead.aiSummary}
                  </p>
                ) : null}
                <DraftMeta item={open} lead={lead} edit={editOf(open)} names={names} me={me} />
              </div>

              <div className="px-5 py-4">
                {skipped ? (
                  <SkippedDraft item={open} canSend={canSend} names={names} me={me} />
                ) : (
                  <>
                    {holderOf(open) ? (
                      <TakeOverNotice holder={holderOf(open) as Holder} leadId={open.leadId as number} back={href(open.id)} canAct={canSend} />
                    ) : null}
                    {editingNow(open) ? (
                      <Notice tone="warn" className="mb-4">
                        {who(editingNow(open)?.actor, names)} edited this draft {fmtAgo(editingNow(open)?.at)} and may still be on it. Check with them before you send.
                      </Notice>
                    ) : null}
                    {openProblems.length ? (
                      <ProblemList problems={openProblems} leadId={open.leadId} />
                    ) : open.error ? (
                      <p className="mb-3 text-[12.5px] text-muted">Last try didn&apos;t go out: {open.error}</p>
                    ) : null}
                    {canSend ? (
                      <DraftPane
                        key={open.id}
                        id={open.id}
                        initial={{ toEmail: open.toEmail, subject: open.subject, body: open.body }}
                        problems={openProblems.map((p) => p.text)}
                        blocked={holderOf(open) ? `${holderOf(open)?.name} is on this lead. Take it over first.` : blocked}
                        nextId={nextId}
                        from={from}
                        via={via}
                        opened={openedOf(open)}
                        pageUrl={sender.pageUrl}
                        gmailLinked={Boolean(gmail)}
                      />
                    ) : (
                      <ReadOnly item={open} />
                    )}
                  </>
                )}
              </div>
            </Card>
          ) : null}
        </div>
      )}
    </EmailDesk>
  );
}

/**
 * Connect Gmail: a nudge until it's connected (then Open in Gmail writes the
 * draft itself and sends are marked by themselves), one quiet line after.
 */
function GmailBar({
  ready,
  connection,
  address,
}: {
  ready: boolean;
  connection: Awaited<ReturnType<typeof gmailConnection>>;
  address: string;
}) {
  if (!ready) {
    return (
      <p className="mb-4 text-[12.5px] text-muted">
        Soon: once the two Google keys are added in Vercel, Connect Gmail lets Open in Gmail write the draft for you, with no copy and paste.
      </p>
    );
  }
  if (!connection) {
    return (
      <Notice tone="info" className="mb-4">
        <span className="flex flex-wrap items-center justify-between gap-3">
          <span>
            Connect your Gmail ({address}) once. Then Open in Gmail writes the draft straight into your Gmail, and sent emails are marked by themselves.
          </span>
          <a href="/api/google/connect" className="inline-flex h-9 items-center rounded-full bg-ink px-4 text-[13px] font-semibold text-white hover:bg-ink-2">
            Connect Gmail
          </a>
        </span>
      </Notice>
    );
  }
  if (connection.lastError) {
    return (
      <Notice tone="warn" className="mb-4">
        <span className="flex flex-wrap items-center justify-between gap-3">
          <span>Gmail needs reconnecting: {connection.lastError}</span>
          <a href="/api/google/connect" className="inline-flex h-9 items-center rounded-full bg-ink px-4 text-[13px] font-semibold text-white hover:bg-ink-2">
            Reconnect Gmail
          </a>
        </span>
      </Notice>
    );
  }
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
      <span className="size-2 rounded-full bg-ok" aria-hidden />
      <span>
        Gmail connected: {connection.email}
        {connection.lastCheckAt ? `, sends last checked ${fmtAgo(new Date(connection.lastCheckAt))}` : ""}
      </span>
      <form action={disconnectGmail}>
        <ConfirmSubmit label="Disconnect" question="Disconnect Gmail? Open in Gmail goes back to copy and paste." confirmLabel="Yes, disconnect" size="sm" />
      </form>
    </div>
  );
}

/** "Priya is on this lead" with a Take over button (the claim lock). */
function TakeOverNotice({ holder, leadId, back, canAct }: { holder: Holder; leadId: number; back: string; canAct: boolean }) {
  return (
    <Notice tone="warn" className="mb-4">
      <span className="flex flex-wrap items-center justify-between gap-3">
        <span>
          {holder.why === "owner" ? `This is ${holder.name}'s lead` : `${holder.name} picked this lead up ${fmtAgo(holder.at)}`}, so it can&apos;t be sent from here. Check with them, or take it over.
        </span>
        {canAct ? (
          <form action={takeOverAction}>
            <input type="hidden" name="leadId" value={leadId} />
            <input type="hidden" name="back" value={back} />
            <SubmitButton size="sm" variant="outline" pendingText="Taking over…">
              Take over
            </SubmitButton>
          </form>
        ) : null}
      </span>
    </Notice>
  );
}

/** "First email · Verified · Drafted 26 Nov · Edited by Priya, 5 min ago" */
function DraftMeta({ item, lead, edit, names, me }: { item: OutboxItem; lead: Lead | undefined; edit: Mark | undefined; names: Names; me: string }) {
  const by = startedBy(item);
  const status = verifiedByLead(item, lead) ? "Verified" : item.emailStatus;
  const parts: ReactNode[] = [
    item.type,
    <StatusPill key="s" status={status} />,
    `${by ? `Started by ${whoMid(by, names, me)}` : "Drafted"} ${fmtDate(item.draftedOn)}`,
  ];
  if (edit) parts.push(`Edited by ${whoMid(edit.actor, names, me)}, ${fmtAgo(edit.at)}`);
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
      {parts.map((p, i) => (
        <span key={i} className="inline-flex items-center gap-2">
          {i > 0 ? <span aria-hidden>·</span> : null}
          {p}
        </span>
      ))}
    </p>
  );
}

function ProblemList({ problems, leadId }: { problems: Problem[]; leadId: number | null }) {
  const fixOnLead = leadId && problems.some((p) => p.fix === "lead");
  return (
    <Notice tone="bad" className="mb-4" title={problems.length === 1 ? "Can't send yet" : `Can't send yet: ${problems.length} things to fix`}>
      {problems.length === 1 ? (
        <p>{problems[0].text}</p>
      ) : (
        <ul className="list-disc pl-5">
          {problems.map((x) => (
            <li key={x.text}>{x.text}</li>
          ))}
        </ul>
      )}
      {fixOnLead ? (
        <ButtonLink href={`/leads/${leadId}`} variant="outline" size="sm" className="mt-2.5">
          Open the lead
        </ButtonLink>
      ) : null}
    </Notice>
  );
}

function ReadOnly({ item }: { item: OutboxItem }) {
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-muted">To {item.toEmail}</p>
      <p className="font-semibold text-ink">{item.subject}</p>
      <pre className="whitespace-pre-wrap rounded-[10px] border border-line bg-cream/50 px-3 py-2 font-sans text-[14px] leading-relaxed text-ink-2">{item.body}</pre>
    </div>
  );
}

function SkippedDraft({ item, canSend, names, me }: { item: OutboxItem; canSend: boolean; names: Names; me: string }) {
  const by = item.notes.match(/^Skipped by (\S+)/)?.[1];
  const why = by ? `Skipped by ${whoMid(by, names, me)}, ${fmtAgo(item.updatedAt)}.` : item.notes ? `Skipped: ${item.notes}.` : "";
  return (
    <div className="space-y-4">
      {why ? <p className="text-[13px] text-ink-2">{why}</p> : null}
      <ReadOnly item={item} />
      {canSend ? (
        <div className="flex flex-wrap items-center gap-2">
          <form action={backToDrafts}>
            <input type="hidden" name="id" value={item.id} />
            <SubmitButton variant="outline" pendingText="Moving…">
              Back to drafts
            </SubmitButton>
          </form>
          <form action={deleteDraft} className="ml-auto">
            <input type="hidden" name="id" value={item.id} />
            <ConfirmSubmit label="Delete" question="Delete this draft for good?" confirmLabel="Yes, delete" size="md" />
          </form>
        </div>
      ) : null}
    </div>
  );
}
