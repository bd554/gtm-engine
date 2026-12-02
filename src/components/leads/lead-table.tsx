import clsx from "clsx";
import Link from "next/link";
import type { Lead } from "@/db/schema";
import { Badge, ListKeys, ScorePill, StatusDot, Table, TD, TH, THead, TR } from "@/components/ui";
import { addDays, fmtDate, LOCALE, toYmd, TZ, TZ_OFFSET } from "@/lib/dates";
import { fmtAgo } from "@/lib/dates";
import { Muted, NextStep, ReachOutText } from "./bits";
import { leadHref, leadName, reachChannels } from "./side";
import { OwnerChip, type OwnerMap } from "./owner";
import { RenameLead } from "./rename-lead";

/** The second line: the real person and company when the team has named the lead. */
function subLine(lead: Lead): string {
  const real = lead.label ? [lead.name, lead.company] : [lead.name && lead.company ? lead.company : ""];
  return [...real, lead.city, lead.repeatPotential ? `Work: ${lead.repeatPotential.toLowerCase()}` : ""].filter(Boolean).join(" · ");
}

function LeadCell({ lead, canEdit }: { lead: Lead; canEdit: boolean }) {
  const title = leadName(lead);
  const sub = subLine(lead);
  return (
    <div className="min-w-[170px] max-w-[280px]">
      <span className="inline-flex flex-wrap items-center gap-0.5">
        <Link href={leadHref(lead)} className="font-semibold text-ink underline-offset-2 hover:text-brand-text hover:underline">
          {title}
        </Link>
        {canEdit ? <RenameLead leadId={lead.id} label={lead.label} placeholder={title} className="transition-opacity pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100" /> : null}
      </span>
      {lead.archived ? (
        <Badge tone="idle" className="ml-1.5 align-middle">
          Archived
        </Badge>
      ) : null}
      {sub ? <div className="truncate text-[12.5px] text-muted">{sub}</div> : null}
    </div>
  );
}

function NeedCell({ lead }: { lead: Lead }) {
  if (!lead.domain && !lead.aiSummary) return <Muted>–</Muted>;
  return (
    <div className="min-w-[160px] max-w-[220px]">
      {lead.domain ? <div className="font-medium text-ink">{lead.domain}</div> : null}
      {lead.aiSummary ? (
        <div className="truncate text-[12.5px] text-muted" title={lead.aiSummary}>
          {lead.aiSummary}
        </div>
      ) : null}
    </div>
  );
}

/** Where we can reach them: Email, LinkedIn, Reddit, X. */
function ChannelCell({ lead }: { lead: Lead }) {
  // Plain words, not chips: one row should carry at most two coloured pills (tier and status).
  const list = reachChannels(lead);
  return <div className={clsx("max-w-[150px] text-[13px]", list.length === 1 && list[0] === "Other" ? "text-muted" : "text-ink-2")}>{list.join(" · ")}</div>;
}

/** "Today · 30 Nov", "Yesterday · 29 Nov", "Fri · 27 Nov" */
function dayLabel(ymd: string, today: string): string {
  const d = fmtDate(ymd);
  if (ymd === today) return `Today · ${d}`;
  if (ymd === addDays(today, -1)) return `Yesterday · ${d}`;
  const wd = new Intl.DateTimeFormat(LOCALE, { weekday: "short", timeZone: TZ }).format(new Date(`${ymd}T12:00:00${TZ_OFFSET}`));
  return `${wd} · ${d}`;
}

/** Rows split by the day they were added (IST), newest first, keeping their order inside a day. */
export function groupByDay(rows: Lead[], today: string): { day: string; label: string; rows: Lead[] }[] {
  const out: { day: string; label: string; rows: Lead[] }[] = [];
  for (const l of rows) {
    const day = toYmd(l.createdAt);
    const g = out.find((x) => x.day === day);
    if (g) g.rows.push(l);
    else out.push({ day, label: dayLabel(day, today), rows: [l] });
  }
  return out.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
}

/** Phones: one tappable block per lead instead of a sideways-scrolling table. */
function PhoneList({ rows, today, owners, canEdit, byDay }: { rows: Lead[]; today: string; owners: OwnerMap; canEdit: boolean; byDay: boolean }) {
  const groups = byDay ? groupByDay(rows, today) : [{ day: "", label: "", rows }];
  return (
    <div className="md:hidden">
      {groups.map((g) => (
        <section key={g.day || "all"}>
          {g.label ? (
            <h3 className="sticky top-0 z-20 border-b border-line/70 bg-cream px-4 py-1.5 text-[12.5px] font-semibold text-ink-2">
              {g.label} <span className="font-normal text-muted">· {g.rows.length}</span>
            </h3>
          ) : null}
          <PhoneRows rows={g.rows} today={today} owners={owners} canEdit={canEdit} />
        </section>
      ))}
    </div>
  );
}

function PhoneRows({ rows, today, owners, canEdit }: { rows: Lead[]; today: string; owners: OwnerMap; canEdit: boolean }) {
  return (
    <ul className="divide-y divide-line/70">
      {rows.map((l) => {
        const title = leadName(l);
        const sub = subLine(l);
        return (
          <li key={l.id} className="relative px-4 py-3">
            {/* Phone card: name and tier on top, then who and what, then status (a dot), how we reach them (quiet text) and owner on one row: one pill per card. */}
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1">
                <Link href={leadHref(l)} className="block min-w-0 truncate font-semibold text-ink after:absolute after:inset-0 after:content-['']">
                  {title}
                </Link>
                {canEdit ? <RenameLead leadId={l.id} label={l.label} placeholder={title} /> : null}
              </div>
              <span className="shrink-0">
                <ScorePill score={l.score} fit={l.fit} signal={l.signal} tier={l.tier} track={l.track} />
              </span>
            </div>
            {sub ? <p className="truncate text-[12.5px] text-muted">{sub}</p> : null}
            {l.domain ? <p className="mt-0.5 truncate text-[13px] text-ink-2">{l.domain}</p> : null}
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <StatusDot status={l.status} />
              <ReachOutText lead={l} />
              {l.ownerUserId ? <OwnerChip owner={owners.get(l.ownerUserId)} compact /> : null}
            </div>
            {l.nextStep || l.nextDate ? (
              <div className="mt-1.5">
                <NextStep status={l.status} nextStep={l.nextStep} nextDate={l.nextDate} today={today} compact />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const COLS = 8;

/** The Leads list: one row per lead, the columns read most. `byDay` splits it into one group per day added. */
export function LeadTable({ rows, today, owners, canEdit = false, byDay = false }: { rows: Lead[]; today: string; owners: OwnerMap; canEdit?: boolean; byDay?: boolean }) {
  const groups = byDay ? groupByDay(rows, today) : [{ day: "", label: "", rows }];
  return (
    <>
      <PhoneList rows={rows} today={today} owners={owners} canEdit={canEdit} byDay={byDay} />
      <ListKeys className="hidden md:block">
    <Table>
      <THead>
        <tr>
          <TH>Tier</TH>
          <TH>Lead</TH>
          <TH>What they need</TH>
          <TH>Channel</TH>
          <TH>Status</TH>
          <TH>Owner</TH>
          <TH>Next step</TH>
          <TH>Found</TH>
        </tr>
      </THead>
      {groups.map((g) => (
      <tbody key={g.day || "all"}>
        {g.label ? (
          <tr>
            <td colSpan={COLS} className="border-y border-line/70 bg-cream px-4 py-1.5 text-[12.5px] font-semibold text-ink-2">
              {g.label} <span className="font-normal text-muted">· {g.rows.length} {g.rows.length === 1 ? "lead" : "leads"}</span>
            </td>
          </tr>
        ) : null}
        {g.rows.map((l) => (
          <TR key={l.id} data-row className="group">
            <TD>
              <ScorePill score={l.score} fit={l.fit} signal={l.signal} tier={l.tier} track={l.track} />
            </TD>
            <TD>
              <LeadCell lead={l} canEdit={canEdit} />
            </TD>
            <TD>
              <NeedCell lead={l} />
            </TD>
            <TD>
              <ChannelCell lead={l} />
            </TD>
            <TD>
              <StatusDot status={l.status} />
            </TD>
            <TD>
              <OwnerChip owner={l.ownerUserId ? owners.get(l.ownerUserId) : null} compact empty="–" />
            </TD>
            <TD className="min-w-[140px]">
              <NextStep status={l.status} nextStep={l.nextStep} nextDate={l.nextDate} today={today} compact />
            </TD>
            <TD className="whitespace-nowrap">
              <div className="max-w-[120px] truncate text-[13px] text-ink-2">{l.source || "–"}</div>
              <Muted>{fmtAgo(l.createdAt)}</Muted>
            </TD>
          </TR>
        ))}
      </tbody>
      ))}
    </Table>
      </ListKeys>
    </>
  );
}
