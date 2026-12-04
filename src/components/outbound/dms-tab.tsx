/**
 * Reach out → DMs & replies: leads we reach by hand (LinkedIn DM, a reply on
 * their post, a call). Copy the message, open the post, send it yourself, then
 * press Done: the lead moves to Contacted and gets a follow-up date.
 * The GTM engine never opens or fetches LinkedIn; links open only on a click.
 *
 * Three people share this list: copying a message (or opening the post) shows
 * the others "Priya is on it", and a second Done says who already did it.
 */
import Link from "next/link";
import clsx from "clsx";
import { and, eq, inArray } from "drizzle-orm";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { getDb, schema } from "@/db";
import type { Lead } from "@/db/schema";
import { DM_MIN_SCORE, dmsWaiting, dmsWaitingCount } from "@/lib/reach-out";
import { REACH_OUT_METHODS, reachOutMethod } from "@/lib/reach-out-shared";
import { replyText } from "@/lib/reply-draft";
import { fmtAgo, fmtDate } from "@/lib/dates";
import { Badge, ButtonLink, Card, EmptyState, Notice, ScorePill, ShowMore, SubmitButton, buttonClass } from "@/components/ui";
import { CopyButton } from "@/components/brief/copy-button";
import { leadHref } from "@/components/leads/side";
import { setReachOutAction } from "@/components/leads/reach-actions";
import { dmDone, takeOverAction } from "./actions";
import { holdersFor, type Holder } from "@/lib/claims";
import { contactedBy, dmClaims, type Mark } from "./activity";
import { AutoSelect } from "./auto-select";
import { DmClaim } from "./dm-claim";
import { userNames, who, type Names } from "./people";
import { Toolbar } from "./toolbar";

/** The "— Post as a comment under the post. <tip>" line saved after the reply text. */
function draftHint(saved: string): string {
  return saved.match(/\n\n— ((?:Post as a comment|Send as a DM)[\s\S]*)$/)?.[1]?.trim() ?? "";
}

export async function DmsTab({
  me,
  canEdit,
  all,
  switcher,
  notice,
  done,
}: {
  me: string;
  canEdit: boolean;
  all: boolean;
  switcher: ReactNode;
  notice: ReactNode;
  /** The Done that just happened (`dm-done`), or a Done someone else beat us to (`dm-already`). */
  done: { kind: string; leadId: number | null };
}) {
  let leads: Lead[] = [];
  let strong = 0;
  let everyone = 0;
  let names: Names = new Map();
  try {
    [leads, strong, everyone, names] = await Promise.all([
      dmsWaiting({ minScore: all ? 0 : DM_MIN_SCORE, limit: 100 }),
      dmsWaitingCount(),
      dmsWaitingCount(0),
      userNames(),
    ]);
  } catch (error) {
    console.error("DmsTab initial fetch error:", error);
  }
  const weak = everyone - strong;
  const ids = leads.map((l) => l.id);
  let claims: Map<number, Mark> = new Map();
  let holders: Map<number, Holder> = new Map();
  let drafts: { id: number; leadId: number | null }[] = [];
  try {
    const db = await getDb();
    [claims, holders, drafts] = await Promise.all([
      dmClaims(ids),
      holdersFor(leads, me),
      ids.length
        ? db
            .select({ id: schema.outbox.id, leadId: schema.outbox.leadId })
            .from(schema.outbox)
            .where(and(eq(schema.outbox.status, "Drafted"), inArray(schema.outbox.leadId, ids)))
        : Promise.resolve([] as { id: number; leadId: number | null }[]),
    ]);
  } catch (error) {
    console.error("DmsTab database error:", error);
  }
  const emailDraft = new Map(drafts.map((d) => [d.leadId, d.id]));

  return (
    <>
      <Toolbar switcher={switcher}>
        {weak > 0 ? (
          <ButtonLink href={all ? "/reach-out?tab=dms" : "/reach-out?tab=dms&all=1"} variant="outline">
            {all ? "Hide weak leads" : `Show weak leads too (${weak})`}
          </ButtonLink>
        ) : null}
      </Toolbar>
      {notice}
      <DoneNotice done={done} names={names} me={me} />

      {!leads.length ? (
        <Card>
          <EmptyState title="No DMs or replies waiting">Good leads without an email address show up here, with the message Claude drafted for them.</EmptyState>
        </Card>
      ) : (
        <div className="space-y-3">
          <ShowMore initial={5} noun="more leads">
            {leads.map((l) => (
              <DmCard key={l.id} lead={l} canEdit={canEdit} all={all} claim={claims.get(l.id)} holder={holders.get(l.id)} emailDraftId={emailDraft.get(l.id)} names={names} me={me} />
            ))}
          </ShowMore>
        </div>
      )}
    </>
  );
}

async function DoneNotice({ done, names, me }: { done: { kind: string; leadId: number | null }; names: Names; me: string }) {
  if (!done.leadId || (done.kind !== "dm-done" && done.kind !== "dm-already" && done.kind !== "dm-held")) return null;
  let lead: typeof schema.leads.$inferSelect | undefined = undefined;
  try {
    const db = await getDb();
    lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, done.leadId) });
  } catch (error) {
    console.error("DoneNotice database error:", error);
  }
  if (!lead) return null;
  const name = lead.name || lead.company || "This lead";
  if (done.kind === "dm-held") {
    return (
      <Notice tone="warn" className="mb-4">
        Not marked: a teammate is on {name}. Check with them, or press Take over on the card first.
      </Notice>
    );
  }
  if (done.kind === "dm-done") {
    return (
      <Notice tone="ok" className="mb-4">
        Done. {name} moved to Contacted, with a follow-up date. They&apos;re in the Sent tab.
      </Notice>
    );
  }
  let mark: Mark | undefined = undefined;
  try {
    mark = (await contactedBy([lead.id])).get(lead.id);
  } catch (error) {
    console.error("DoneNotice contactedBy error:", error);
  }
  const by = mark ? who(mark.actor, names, me) : "";
  return (
    <Notice tone="warn" className="mb-4">
      {by && by !== "You" ? `${by} already marked ${name} as reached, ${fmtAgo(mark?.at)}.` : `${name} was already marked as reached.`} Nothing changed, so don&apos;t send them a second message.
    </Notice>
  );
}

function DmCard({
  lead,
  canEdit,
  all,
  claim,
  holder,
  emailDraftId,
  names,
  me,
}: {
  lead: Lead;
  canEdit: boolean;
  all: boolean;
  claim: Mark | undefined;
  /** A teammate who holds this lead (the claim lock); only they can press Done until it's taken over. */
  holder: Holder | undefined;
  emailDraftId: number | undefined;
  names: Names;
  me: string;
}) {
  const method = reachOutMethod(lead);
  const text = lead.replyDraft ? replyText(lead.replyDraft) : "";
  const hint = lead.replyDraft ? draftHint(lead.replyDraft) : "";
  const link = lead.signalLink || lead.profileLink;
  const linkLabel = lead.signalLink ? "Open post" : "Open profile";
  const name = lead.name || lead.company || "Unnamed lead";
  const claimer = claim ? who(claim.actor, names, me) : "";

  const meta = [lead.name && lead.company ? lead.company : "", lead.signalDate ? `Posted ${fmtDate(lead.signalDate)}` : ""].filter(Boolean).join(" · ");
  const methodControl = (className: string) =>
    canEdit ? (
      <AutoSelect
        action={setReachOutAction}
        fields={{ leadId: lead.id }}
        name="method"
        value={method}
        options={REACH_OUT_METHODS}
        label="How we reach them"
        className={className}
      />
    ) : (
      <span className="text-[13px] text-muted">{method}</span>
    );
  const openLink = (className?: string, buttonExtra?: string) =>
    link ? (
      <DmClaim leadId={lead.id} enabled={canEdit && !holder} className={className}>
        <a href={link} target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "sm", buttonExtra)}>
          {linkLabel}
          <ExternalLink size={13} aria-hidden />
        </a>
      </DmClaim>
    ) : null;
  const doneButton = (className?: string) =>
    canEdit && holder ? (
      <form action={takeOverAction} className={className}>
        <input type="hidden" name="leadId" value={lead.id} />
        <input type="hidden" name="back" value={`/reach-out?tab=dms${all ? "&all=1" : ""}`} />
        <SubmitButton size="sm" variant="outline" pendingText="Taking over…" className="w-full" title={`${holder.name} is on this lead. Take it over to send the DM yourself.`}>
          Take over
        </SubmitButton>
      </form>
    ) : canEdit ? (
      <form action={dmDone} className={className}>
        <input type="hidden" name="leadId" value={lead.id} />
        {all ? <input type="hidden" name="all" value="1" /> : null}
        <SubmitButton size="sm" pendingText="Saving…" className="w-full" title="I sent it. Move this lead to Contacted.">
          Done
        </SubmitButton>
      </form>
    ) : null;

  return (
    <Card className="px-4 py-4 sm:px-5">
      <div className="flex items-start justify-between gap-3 sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <Link href={leadHref(lead)} className="-my-1 inline-block max-w-full truncate py-1 text-[15px] font-semibold text-ink hover:underline">
                {name}
              </Link>
              {/* Phone: company and date sit on their own line below; the tier sits top right. */}
              {lead.name && lead.company ? <span className="hidden text-[14px] text-muted sm:inline">· {lead.company}</span> : null}
              <span className="hidden sm:inline-flex">
                <ScorePill score={lead.score} fit={lead.fit} signal={lead.signal} tier={lead.tier} track={lead.track} />
              </span>
              {lead.signalDate ? <span className="hidden text-[12.5px] text-muted sm:inline">Posted {fmtDate(lead.signalDate)}</span> : null}
            </p>
            <span className="shrink-0 sm:hidden">
              <ScorePill score={lead.score} fit={lead.fit} signal={lead.signal} tier={lead.tier} track={lead.track} />
            </span>
          </div>
          {meta ? <p className="truncate text-[13px] text-muted sm:hidden">{meta}</p> : null}
          {(holder && holder.why === "owner") || claim ? (
            <p className="mt-1.5 flex flex-wrap gap-1.5">
              {holder && holder.why === "owner" ? <Badge tone="warn">{holder.name}&apos;s lead</Badge> : null}
              {claim ? (
                <Badge tone={claimer === "You" ? "plain" : "warn"} title="Copied the message or opened the post">
                  {claimer === "You" ? "You're on it" : `${claimer} is on it`} · {fmtAgo(claim.at)}
                </Badge>
              ) : null}
            </p>
          ) : null}
          {lead.aiSummary ? (
            // Phone: the message below says it already, so the summary only shows when there's no draft.
            <div className={clsx(text && "hidden sm:block")}>
              <p className="mt-1 line-clamp-1 text-[13.5px] text-ink-2" title={lead.aiSummary}>
                {lead.aiSummary}
              </p>
            </div>
          ) : null}
        </div>
        <div className="hidden shrink-0 items-center gap-2 sm:flex">
          {methodControl("w-[150px]")}
          {openLink()}
          {doneButton()}
        </div>
      </div>

      <div className="mt-3 rounded-[10px] border border-line/70 bg-cream/50 px-3.5 py-3">
        {text ? (
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-ink">{text}</p>
              {hint ? <p className="mt-1.5 text-[12.5px] text-muted">{hint}</p> : null}
            </div>
            <DmClaim leadId={lead.id} enabled={canEdit && !holder} className="hidden sm:inline-flex">
              <CopyButton text={text} />
            </DmClaim>
          </div>
        ) : (
          <p className="text-[13.5px] text-muted">No message yet. The GTM engine drafts one within the hour; or write a short one yourself, then press Done.</p>
        )}
      </div>

      {/* Phone: one row of equal buttons under the message, then how we reach them. */}
      <div className="mt-3 flex gap-2 sm:hidden">
        {text ? (
          <DmClaim leadId={lead.id} enabled={canEdit && !holder} className="flex flex-1">
            <CopyButton text={text} className="w-full" />
          </DmClaim>
        ) : null}
        {openLink("flex flex-1", "w-full")}
        {doneButton("flex-1")}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 sm:hidden">
        <span className="text-[12.5px] text-muted">Reach out by</span>
        {methodControl("w-[160px]")}
      </div>

      {emailDraftId ? (
        <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
          <span>An email to them is waiting too. Send one or the other, not both.</span>
          <ButtonLink href={`/reach-out?draft=${emailDraftId}`} variant="outline" size="sm">
            See the email
          </ButtonLink>
        </p>
      ) : null}
    </Card>
  );
}
