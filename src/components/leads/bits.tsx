import clsx from "clsx";
import type { ReactNode } from "react";
import { CircleDot, Mail, MessageSquare, Phone, Reply, type LucideIcon } from "lucide-react";
import { Badge, StatusPill } from "@/components/ui";
import { fmtDate } from "@/lib/dates";
import { REACH_OUT_TONE, reachOutMethod, type ReachOutMethod } from "@/lib/reach-out-shared";
import { noFollowUpStatuses } from "./side";

const Dash = () => <span className="text-muted">–</span>;

/** "Follow-up 1 · 26 Nov", red when the date has passed and a follow-up is still needed. */
export function NextStep({
  status,
  nextStep,
  nextDate,
  today,
  compact = false,
}: {
  status: string;
  nextStep: string;
  nextDate: string | null;
  today: string;
  compact?: boolean;
}) {
  if (!nextStep && !nextDate) return <Dash />;
  const open = !noFollowUpStatuses("client").includes(status);
  const overdue = open && nextDate !== null && nextDate < today;
  const dueToday = open && nextDate === today;
  return (
    <span className={clsx("inline-flex flex-col", compact && "text-[12.5px]")}>
      {nextStep ? <span className="text-ink">{nextStep}</span> : null}
      {nextDate ? (
        <span className={clsx("whitespace-nowrap", overdue ? "font-semibold text-bad" : dueToday ? "font-semibold text-[#8a5d00]" : "text-muted")}>
          {fmtDate(nextDate)}
          {overdue ? " · overdue" : dueToday ? " · today" : ""}
        </span>
      ) : null}
    </span>
  );
}

const REACH_ICON: Record<ReachOutMethod, LucideIcon> = {
  Email: Mail,
  "LinkedIn DM": MessageSquare,
  "Reply on post": Reply,
  Call: Phone,
  Other: CircleDot,
};

/** The one tag that says how we reach this lead. */
export function ReachOutBadge({ lead, className }: { lead: { channel: string; email: string; signalLink: string }; className?: string }) {
  const method = reachOutMethod(lead);
  const Icon = REACH_ICON[method];
  return (
    <Badge tone={REACH_OUT_TONE[method]} className={className} title={`Reach out by ${method}`}>
      <Icon size={12} aria-hidden />
      {method}
    </Badge>
  );
}

/** The same as ReachOutBadge, as quiet text with its icon (for list rows that already have pills). */
export function ReachOutText({ lead, className }: { lead: { channel: string; email: string; signalLink: string }; className?: string }) {
  const method = reachOutMethod(lead);
  const Icon = REACH_ICON[method];
  return (
    <span className={clsx("inline-flex items-center gap-1 text-[13px] whitespace-nowrap text-muted", className)} title={`Reach out by ${method}`}>
      <Icon size={13} aria-hidden />
      {method}
    </span>
  );
}

export function EmailStatus({ status }: { status: string }) {
  return status && status !== "None" ? <StatusPill status={status} /> : <Dash />;
}

export function Muted({ children }: { children: ReactNode }) {
  return <span className="text-muted">{children}</span>;
}

export function OrDash({ value }: { value: string | null | undefined }) {
  return value ? <>{value}</> : <Dash />;
}
