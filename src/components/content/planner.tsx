"use client";

/**
 * The content calendar page: header with "Accounts" and "Plan a post", one
 * toolbar row (the month controls), the month (Google Calendar style; a day-by-day list on
 * phones) with the ideas notepad on the right (below it on phones), and the
 * small pop-ups: plan a post, a post's details, a busy day, and putting an
 * idea on a day.
 */
import { useMemo, useOptimistic, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AtSign, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Button, ButtonLink, Modal, Notice, PageHeader } from "@/components/ui";
import { movePost } from "@/app/(app)/content/actions";
import { truncate } from "@/lib/format";
import { PLATFORM_SHORT } from "@/lib/owners";
import { IdeasPanel } from "./ideas-panel";
import { Agenda, longDay, MonthGrid, PostChip } from "./month-grid";
import { NETWORK_ERROR, PlanForm, ScheduleForm, type Choice } from "./plan-forms";
import { addedLine, numbersLine, PostDetails } from "./post-modal";
import type { CalPost, IdeaItem } from "./types";

type Open =
  | { kind: "plan"; day: string }
  | { kind: "post"; id: number }
  | { kind: "day"; day: string }
  | { kind: "schedule"; ideaId: number; day: string }
  | null;

export function ContentPlanner({
  month,
  monthLabel,
  days,
  today,
  prevHref,
  nextHref,
  todayHref,
  baseHref,
  posts,
  ideas,
  canEdit,
  openPostId,
}: {
  month: string;
  /** Month name and year, like "March YYYY" */
  monthLabel: string;
  days: string[];
  today: string;
  prevHref: string;
  nextHref: string;
  todayHref: string;
  /** This month's URL without ?post=, to drop it when the linked post closes */
  baseHref: string;
  posts: CalPost[];
  ideas: IdeaItem[];
  canEdit: boolean;
  /** ?post= from a "Best posts" link: open that post straight away */
  openPostId: number | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Open>(openPostId && posts.some((p) => p.id === openPostId) ? { kind: "post", id: openPostId } : null);
  const [choice, setChoice] = useState<Choice>({ postAs: "me", platform: "linkedin" });
  const [flash, setFlash] = useState("");
  const [shown, moveShown] = useOptimistic(posts, (state, m: { id: number; day: string }) => state.map((p) => (p.id === m.id ? { ...p, day: m.day } : p)));
  const [, startMove] = useTransition();

  const byDay = useMemo(() => {
    const map = new Map<string, CalPost[]>();
    for (const p of shown) {
      const list = map.get(p.day) ?? [];
      list.push(p);
      map.set(p.day, list);
    }
    return map;
  }, [shown]);

  const inMonth = shown.filter((p) => p.day.startsWith(month));
  const postedCount = inMonth.filter((p) => p.state === "posted").length;
  const plannedCount = inMonth.length - postedCount;
  const defaultDay = today.startsWith(month) ? today : `${month}-01`;

  /** Close one pop-up. A dialog's close event arrives late, so only clear it if it is still the open one. */
  const closeIf = (kind: NonNullable<Open>["kind"]) => () => {
    setOpen((o) => (o?.kind === kind ? null : o));
    if (kind === "post" && openPostId) router.replace(baseHref, { scroll: false });
  };
  const done = (c: Choice) => {
    setChoice(c);
    setOpen(null);
  };

  const openPost = (id: number) => setOpen({ kind: "post", id });
  const plan = (day: string) => setOpen({ kind: "plan", day });

  function move(id: number, day: string) {
    const p = shown.find((x) => x.id === id);
    if (!p || p.day === day) return;
    if (p.state === "posted" && day > today) {
      setFlash("A posted post can't move to a future day.");
      return;
    }
    setFlash("");
    startMove(async () => {
      moveShown({ id, day });
      try {
        const r = await movePost(id, day);
        if (!r.ok) setFlash(r.error);
      } catch {
        setFlash(NETWORK_ERROR);
      }
    });
  }

  const post = open?.kind === "post" ? shown.find((p) => p.id === open.id) : undefined;
  const idea = open?.kind === "schedule" ? ideas.find((i) => i.id === open.ideaId) : undefined;
  const dayPosts = open?.kind === "day" ? (byDay.get(open.day) ?? []) : [];

  const monthName = monthLabel.split(" ")[0];
  const summary = inMonth.length
    ? `The whole team's posts: ${plannedCount} planned and ${postedCount} posted in ${monthName}.`
    : `The whole team's posts. Nothing in ${monthName} yet.`;

  return (
    <>
      <PageHeader
        title="Content calendar"
        description={summary}
        actions={
          <>
            <ButtonLink href="/content/accounts" variant="outline">
              <AtSign className="h-4 w-4" aria-hidden /> Accounts
            </ButtonLink>
            {canEdit ? (
              <Button onClick={() => plan(defaultDay)}>
                <Plus className="h-4 w-4" aria-hidden /> Plan a post
              </Button>
            ) : null}
          </>
        }
      />

      {/* One toolbar row: the month controls, all 40px tall. */}
      <div className="mb-4 flex items-center gap-2">
        <ButtonLink href={todayHref} variant="outline">
          Today
        </ButtonLink>
        <ButtonLink href={prevHref} variant="ghost" size="icon" className="h-10! w-10!" aria-label="Previous month">
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </ButtonLink>
        <ButtonLink href={nextHref} variant="ghost" size="icon" className="h-10! w-10!" aria-label="Next month">
          <ChevronRight className="h-5 w-5" aria-hidden />
        </ButtonLink>
        <h2 className="ml-1 min-w-0 truncate font-display text-[20px] font-semibold tracking-[-0.01em] text-ink">{monthLabel}</h2>
      </div>

      {flash ? (
        <Notice tone="bad" className="mb-4">
          {flash}
        </Notice>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <MonthGrid
            days={days}
            month={month}
            today={today}
            byDay={byDay}
            canEdit={canEdit}
            onPlan={plan}
            onOpen={openPost}
            onMore={(day) => setOpen({ kind: "day", day })}
            onDropPost={move}
            onDropIdea={(ideaId, day) => setOpen({ kind: "schedule", ideaId, day })}
          />
          <Agenda days={days} month={month} today={today} byDay={byDay} canEdit={canEdit} onPlan={plan} onOpen={openPost} />

          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-3 w-5 rounded-[4px] border border-dashed border-ink/30 bg-paper" /> Planned
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-3 w-5 rounded-[4px] bg-ok-soft" /> Posted, with views once the weekly review is in
            </span>
            {canEdit ? <span className="hidden lg:inline">Drag a post to move it, or drag an idea onto a day.</span> : null}
          </div>
        </div>

        <aside className="min-w-0">
          <IdeasPanel ideas={ideas} canEdit={canEdit} onSchedule={(ideaId) => setOpen({ kind: "schedule", ideaId, day: defaultDay })} />
        </aside>
      </div>

      <Modal open={open?.kind === "plan"} onClose={closeIf("plan")} title="Plan a post" description={open?.kind === "plan" ? longDay(open.day) : undefined}>
        {open?.kind === "plan" ? <PlanForm date={open.day} choice={choice} today={today} onDone={done} /> : null}
      </Modal>

      <Modal
        open={Boolean(post)}
        onClose={closeIf("post")}
        title={post ? `${post.who} on ${PLATFORM_SHORT[post.platform] ?? "no account"}` : ""}
        description={
          post ? (
            <>
              {`${post.state === "posted" ? "Posted on" : "Planned for"} ${longDay(post.day)}${post.time ? `, ${post.time}` : ""}${numbersLine(post) ? ` · ${numbersLine(post)}` : ""}`}
              <span className="block">{addedLine(post)}</span>
            </>
          ) : undefined
        }
      >
        {post ? <PostDetails key={post.id} post={post} canEdit={canEdit} today={today} onClose={closeIf("post")} /> : null}
      </Modal>

      <Modal open={open?.kind === "day"} onClose={closeIf("day")} title={open?.kind === "day" ? longDay(open.day) : ""}>
        <div className="space-y-1.5">
          {dayPosts.map((p) => (
            <PostChip key={p.id} post={p} canEdit={false} onOpen={openPost} roomy />
          ))}
        </div>
        {canEdit && open?.kind === "day" ? (
          <Button variant="outline" className="mt-4" onClick={() => plan(open.day)}>
            <Plus className="h-4 w-4" aria-hidden /> Plan a post on this day
          </Button>
        ) : null}
      </Modal>

      <Modal open={Boolean(idea)} onClose={closeIf("schedule")} title="Put on calendar" description={idea ? truncate(idea.text, 160) : undefined}>
        {idea && open?.kind === "schedule" ? (
          <ScheduleForm
            ideaId={idea.id}
            date={open.day}
            choice={idea.postAs && idea.platform ? { postAs: idea.postAs, platform: idea.platform } : choice}
            onDone={done}
          />
        ) : null}
      </Modal>
    </>
  );
}
