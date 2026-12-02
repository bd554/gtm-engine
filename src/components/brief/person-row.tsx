import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { buttonClass } from "@/components/ui";
import { CopyButton } from "./copy-button";
import { safeHref } from "./keys";
import { FounderStatusButtons, type ItemRef } from "./status-buttons";

export type Person = {
  name: string;
  role?: string | null;
  company?: string | null;
  location?: string | null;
  why?: string | null;
  note?: string | null;
  linkedinUrl?: string | null;
};

/**
 * One person to network with, as a list row: who they are and why on the left,
 * the suggested note and the buttons on the right. Used in the brief (people to
 * connect) and on Networking. LinkedIn opens in a new tab only when clicked;
 * nothing on LinkedIn is automated.
 */
export function PersonRow({
  person: p,
  status,
  item,
  meta,
  actions,
}: {
  person: Person;
  status: string;
  item: ItemRef;
  /** Small grey lines under "why": who added them and when, the last change, the team's notes. */
  meta?: ReactNode;
  /** Extra buttons after Copy note and LinkedIn (e.g. Notes). */
  actions?: ReactNode;
}) {
  const href = safeHref(p.linkedinUrl);
  const who = [p.role, p.company].filter(Boolean).join(" · ");
  return (
    <div className="grid gap-x-6 gap-y-3 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="min-w-0">
        <p className="text-[15px] font-semibold leading-snug text-ink">{p.name}</p>
        {who || p.location ? (
          <p className="mt-0.5 text-[13.5px] text-ink-2">
            {who}
            {who && p.location ? <span className="text-muted"> · </span> : null}
            {p.location ? <span className="text-muted">{p.location}</span> : null}
          </p>
        ) : null}
        {p.why ? (
          <p className="mt-1.5 line-clamp-2 text-[13.5px] leading-relaxed text-ink-2" title={p.why}>
            {p.why}
          </p>
        ) : null}
        {meta ? <div className="mt-1.5 text-[12.5px] text-muted">{meta}</div> : null}
      </div>

      <div className="min-w-0 space-y-2.5">
        {p.note ? (
          <p className="line-clamp-3 rounded-[10px] bg-cream px-3 py-2 text-[13.5px] leading-relaxed text-ink" title={p.note}>
            {p.note}
          </p>
        ) : null}
        {p.note || href || actions ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {p.note ? <CopyButton text={p.note} label="Copy note" /> : null}
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "sm")}>
                LinkedIn <ArrowUpRight size={14} aria-hidden />
              </a>
            ) : null}
            {actions}
          </div>
        ) : null}
        <FounderStatusButtons item={item} status={status} />
      </div>
    </div>
  );
}
