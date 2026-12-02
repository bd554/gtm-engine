import Link from "next/link";
import type { Lead } from "@/db/schema";
import clsx from "clsx";
import { Check } from "lucide-react";
import { ScorePill, ShowMore, StatusPill, SubmitButton } from "@/components/ui";
import { reachOutMethod } from "@/lib/reach-out-shared";
import { CLIENT_STATUSES, OUT_OF_FUNNEL } from "@/lib/vocab";
import { NextStep, ReachOutBadge } from "./bits";
import { markReachedOutAction } from "./reach-actions";
import { leadHref } from "./side";
import { OwnerChip, type OwnerMap } from "./owner";

/** Stages shown on the default board only when they have leads. */
const OPTIONAL_STAGES = ["MQL", "Demo done"];

/** Statuses that still need the first reach-out (mirrors TO_REACH_STATUSES in lib/reach-out). */
const TO_REACH = ["New", "MQL"];

/** On New and MQL cards whose tag isn't Email: one click once you've messaged them. */
function DoneRow({ lead }: { lead: Lead }) {
  return (
    <form action={markReachedOutAction} className="relative z-10 mt-2.5 border-t border-line/70 pt-2.5">
      <input type="hidden" name="leadId" value={lead.id} />
      <SubmitButton size="sm" variant="outline" pendingText="Saving…" className="w-full" title="I reached out: move to Contacted">
        <Check size={14} aria-hidden />
        Mark reached out
      </SubmitButton>
    </form>
  );
}

function LeadCard({ lead, today, canEdit, owners }: { lead: Lead; today: string; canEdit: boolean; owners: OwnerMap }) {
  const title = lead.name || lead.company || "Unnamed lead";
  const sub = [lead.name && lead.company ? lead.company : "", lead.city, lead.repeatPotential ? `Work: ${lead.repeatPotential.toLowerCase()}` : ""].filter(Boolean).join(" · ");
  const method = reachOutMethod(lead);
  return (
    <article className="relative rounded-[12px] border border-line bg-paper px-3 py-2.5 transition-colors hover:border-ink">
      <div className="flex items-start justify-between gap-2">
        <Link href={leadHref(lead)} className="block min-w-0 truncate font-semibold text-ink after:absolute after:inset-0 after:rounded-[12px] after:content-['']">
          {title}
        </Link>
        {lead.ownerUserId ? <OwnerChip owner={owners.get(lead.ownerUserId)} compact /> : null}
      </div>
      {sub ? <p className="truncate text-[12.5px] text-muted">{sub}</p> : null}
      {lead.domain ? <p className="mt-1 truncate text-[12.5px] text-ink-2">{lead.domain}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <ScorePill score={lead.score} fit={lead.fit} signal={lead.signal} tier={lead.tier} track={lead.track} />
        <ReachOutBadge lead={lead} />
      </div>
      {lead.nextDate || lead.nextStep ? (
        <div className="mt-1.5 text-[12.5px] [overflow-wrap:anywhere]">
          <NextStep status={lead.status} nextStep={lead.nextStep} nextDate={lead.nextDate} today={today} compact />
        </div>
      ) : null}
      {canEdit && TO_REACH.includes(lead.status) && !lead.archived && method !== "Email" ? <DoneRow lead={lead} /> : null}
    </article>
  );
}

/**
 * One column per status.
 * funnel = the default "Open leads" view: New to Won, empty columns narrow,
 * MQL and Demo done only when they have leads. Any other Show choice: only the columns with leads.
 */
export function LeadBoard({ rows, today, canEdit, funnel, owners }: { rows: Lead[]; today: string; canEdit: boolean; funnel: boolean; owners: OwnerMap }) {
  const has = (s: string) => rows.some((l) => l.status === s);
  const statuses = CLIENT_STATUSES.filter((s) => {
    if (!funnel) return has(s);
    if ((OUT_OF_FUNNEL as readonly string[]).includes(s)) return false;
    // In-between stages only when someone is in them, so the board fits one screen.
    if (OPTIONAL_STAGES.includes(s)) return has(s);
    return true;
  });
  const columns = statuses.map((status) => ({ status, leads: rows.filter((l) => l.status === status) }));
  return (
    <div className="table-scroll snap-x snap-mandatory pb-2 sm:snap-none">
      <div className="flex items-start gap-2.5">
        {columns.map((col) => (
          <section
            key={col.status}
            className={clsx(
              "flex min-h-[160px] snap-start flex-col rounded-[14px] border border-line bg-cream-deep/50 sm:max-h-[calc(100vh-250px)]",
              // Phone: one column fills most of the screen and the board swipes column by column.
              col.leads.length ? "w-[84vw] shrink-0 sm:w-auto sm:min-w-[180px] sm:flex-1 sm:basis-0" : "w-[116px] shrink-0",
            )}
            aria-label={col.status}
          >
            <header className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
              <StatusPill status={col.status} />
              <span className="text-[12.5px] tabular-nums text-muted">{col.leads.length}</span>
            </header>
            <div className="flex flex-col gap-2 px-2 pb-2 sm:overflow-y-auto">
              {col.leads.length === 0 ? <p className="px-1 py-3 text-center text-[12.5px] text-muted">None</p> : null}
              <ShowMore initial={20} noun="more">
                {col.leads.map((l) => (
                  <LeadCard key={l.id} lead={l} today={today} canEdit={canEdit} owners={owners} />
                ))}
              </ShowMore>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
