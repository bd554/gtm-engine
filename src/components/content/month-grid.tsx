"use client";

/**
 * The month grid (tablets and up) and the day-by-day list (phones), with one
 * chip per post. Planned chips are white with a dashed edge; posted ones are
 * filled green and show their views once known. Drag a chip to another day to
 * move it; drop an idea on a day to plan it.
 */
import { useState, type DragEvent } from "react";
import clsx from "clsx";
import { Check, Eye, Plus } from "lucide-react";
import { Card, EmptyState } from "@/components/ui";
import { fmtCompact } from "@/lib/format";
import { PLATFORM_SHORT } from "@/lib/owners";
import { IconButton, PlatformMark } from "./bits";
import type { CalPost } from "./types";

export const POST_MIME = "application/x-gtm-post";
export const IDEA_MIME = "application/x-gtm-idea";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** Chips shown in a day cell before "+N more". */
const MAX_CHIPS = 2;

const agendaFmt = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const longFmt = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function utc(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

/** "Wed 3 Dec" */
export function shortDay(day: string): string {
  return agendaFmt.format(utc(day));
}

/** "Wednesday, 3 December" */
export function longDay(day: string): string {
  return longFmt.format(utc(day));
}

export function PostChip({ post, canEdit, onOpen, roomy = false }: { post: CalPost; canEdit: boolean; onOpen: (id: number) => void; roomy?: boolean }) {
  const posted = post.state === "posted";
  const views = post.numbers?.impressions;
  const where = PLATFORM_SHORT[post.platform] ?? "no account";
  return (
    <button
      type="button"
      draggable={canEdit}
      onDragStart={(e) => {
        e.stopPropagation();
        e.dataTransfer.setData(POST_MIME, String(post.id));
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(post.id);
      }}
      title={`${post.who} on ${where} · ${posted ? "Posted" : "Planned"}${post.time ? `, ${post.time}` : ""}${post.addedBy ? ` · added by ${post.addedBy}` : ""}\n${post.hook}`}
      className={clsx(
        "block w-full min-w-0 rounded-[7px] border text-left leading-tight",
        roomy ? "px-2.5 py-2" : "px-1 py-1",
        posted ? "border-transparent bg-ok-soft hover:border-ok" : "border-dashed border-ink/30 bg-paper hover:border-ink",
        canEdit && "cursor-grab active:cursor-grabbing",
      )}
    >
      <span className={clsx("flex items-center gap-1", roomy ? "text-[12.5px]" : "text-[11px]")}>
        <PlatformMark platform={post.platform} small={!roomy} />
        <span className="truncate font-semibold text-ink">{post.who}</span>
        {roomy ? <span className="truncate text-muted">on {where}</span> : null}
        {posted ? (
          <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 text-[10.5px] font-semibold tabular-nums text-[#1d7a51]">
            {typeof views === "number" ? (
              // Small chips drop the eye icon so the name fits; the legend says green chips show views.
              <span aria-label={`${fmtCompact(views)} views`} className="inline-flex items-center gap-0.5">
                {roomy ? <Eye className="h-3 w-3" aria-hidden /> : null}
                {fmtCompact(views)}
              </span>
            ) : (
              <Check className="h-3 w-3" aria-label="Posted" />
            )}
          </span>
        ) : null}
      </span>
      <span className={clsx("mt-0.5 block text-ink-2", roomy ? "line-clamp-2 break-words text-[13.5px]" : "truncate text-[11.5px]")}>{post.hook}</span>
    </button>
  );
}

function hasOurData(e: DragEvent): boolean {
  const t = e.dataTransfer.types;
  return t.includes(POST_MIME) || t.includes(IDEA_MIME);
}

export function MonthGrid({
  days,
  month,
  today,
  byDay,
  canEdit,
  onPlan,
  onOpen,
  onMore,
  onDropPost,
  onDropIdea,
}: {
  days: string[];
  month: string;
  today: string;
  byDay: Map<string, CalPost[]>;
  canEdit: boolean;
  onPlan: (day: string) => void;
  onOpen: (id: number) => void;
  onMore: (day: string) => void;
  onDropPost: (id: number, day: string) => void;
  onDropIdea: (id: number, day: string) => void;
}) {
  const [over, setOver] = useState<string | null>(null);

  return (
    <Card className="hidden overflow-hidden sm:block">
      <div className="grid grid-cols-7 border-b border-line bg-cream/60">
        {WEEKDAYS.map((d) => (
          <div key={d} className="px-2 py-1.5 text-[11.5px] font-semibold tracking-[0.04em] text-muted uppercase">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d, i) => {
          const inMonth = d.startsWith(month);
          const list = byDay.get(d) ?? [];
          const shown = list.length > MAX_CHIPS + 1 ? list.slice(0, MAX_CHIPS) : list;
          return (
            <div
              key={d}
              onClick={canEdit ? () => onPlan(d) : undefined}
              onDragOver={(e) => {
                if (!canEdit || !hasOurData(e)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (over !== d) setOver(d);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === d ? null : o));
              }}
              onDrop={(e) => {
                if (!canEdit) return;
                e.preventDefault();
                setOver(null);
                const postId = Number(e.dataTransfer.getData(POST_MIME));
                const ideaId = Number(e.dataTransfer.getData(IDEA_MIME));
                if (postId) onDropPost(postId, d);
                else if (ideaId) onDropIdea(ideaId, d);
              }}
              className={clsx(
                "group min-h-[104px] min-w-0 border-line p-1",
                i % 7 !== 6 && "border-r",
                i < days.length - 7 && "border-b",
                !inMonth && "bg-cream/45",
                canEdit && "cursor-pointer hover:bg-cream/30",
                over === d && "bg-brand-soft/60 ring-2 ring-brand-ui ring-inset",
              )}
            >
              <div className="mb-1 flex items-center justify-between">
                <span
                  className={clsx(
                    "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12px] font-semibold tabular-nums",
                    d === today ? "bg-brand-ui text-white" : inMonth ? "text-ink" : "text-muted",
                  )}
                >
                  {Number(d.slice(8))}
                </span>
                {canEdit ? (
                  <IconButton
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlan(d);
                    }}
                    aria-label={`Plan a post on ${longDay(d)}`}
                    title="Plan a post"
                    className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                  </IconButton>
                ) : null}
              </div>
              <div className="space-y-1">
                {shown.map((p) => (
                  <PostChip key={p.id} post={p} canEdit={canEdit} onOpen={onOpen} />
                ))}
                {list.length > shown.length ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onMore(d);
                    }}
                    className="block w-full rounded-[6px] px-1.5 text-left text-[11.5px] font-semibold text-ink-2 hover:bg-cream-deep hover:text-ink"
                  >
                    +{list.length - shown.length} more
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** Phones: the month's days that have posts, one card per day. */
export function Agenda({
  days,
  month,
  today,
  byDay,
  canEdit,
  onPlan,
  onOpen,
}: {
  days: string[];
  month: string;
  today: string;
  byDay: Map<string, CalPost[]>;
  canEdit: boolean;
  onPlan: (day: string) => void;
  onOpen: (id: number) => void;
}) {
  const withPosts = days.filter((d) => d.startsWith(month) && byDay.has(d));
  if (!withPosts.length) {
    return (
      <Card className="sm:hidden">
        <EmptyState title="Nothing on the calendar this month">Planned and posted posts show up here, day by day.</EmptyState>
      </Card>
    );
  }
  return (
    <ol className="space-y-3 sm:hidden">
      {withPosts.map((d) => (
        <li key={d}>
          <Card>
            <div className="flex items-center justify-between px-4 pt-3 pb-2">
              <p className="text-[13.5px] font-semibold text-ink">
                {shortDay(d)}
                {d === today ? <span className="ml-2 rounded-full bg-brand-ui px-2 py-0.5 text-[11px] font-semibold text-white">Today</span> : null}
              </p>
              {canEdit ? (
                <IconButton onClick={() => onPlan(d)} aria-label={`Plan a post on ${longDay(d)}`} big>
                  <Plus className="h-4 w-4" aria-hidden />
                </IconButton>
              ) : null}
            </div>
            <div className="space-y-1.5 px-4 pb-3">
              {(byDay.get(d) ?? []).map((p) => (
                <PostChip key={p.id} post={p} canEdit={false} onOpen={onOpen} roomy />
              ))}
            </div>
          </Card>
        </li>
      ))}
    </ol>
  );
}
