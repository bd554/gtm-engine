import { Badge, toneForStatus } from "@/components/ui";
import { setFounderStatus, setVideoStatus } from "./actions";
import { ChoiceButton } from "./choice-button";
import { statusLabel } from "./keys";

/** Where the item lives: a table row (id), or a brief (date + position). */
export type ItemRef = { id: number | null; date?: string | null; index?: number };

/** The networking steps, in order. Skip sits apart from them. */
const FOUNDER_STEPS = [
  { value: "requested", label: "Sent request" },
  { value: "connected", label: "Connected" },
  { value: "talked", label: "Talked" },
] as const;
const STEP_RANK: Record<string, number> = { suggested: 0, requested: 1, connected: 2, talked: 3 };

const VIDEO_CHOICES = [
  { value: "saved", label: "Save" },
  { value: "watched", label: "Watched" },
];

function Hidden({ item }: { item: ItemRef }) {
  return (
    <>
      {item.id ? <input type="hidden" name="id" value={item.id} /> : null}
      {!item.id && item.date ? <input type="hidden" name="date" value={item.date} /> : null}
      {!item.id && item.index !== undefined ? <input type="hidden" name="index" value={item.index} /> : null}
    </>
  );
}

/**
 * Sent request → Connected → Talked, then Skip on its own. Steps already behind
 * them get a tick and the likely next step a darker outline. Clicking the
 * current step undoes it (one step back); clicking Skipped puts them back to
 * "to connect".
 */
export function FounderStatusButtons({ item, status }: { item: ItemRef; status: string }) {
  const rank = STEP_RANK[status] ?? -1;
  const skipped = status === "skipped";
  return (
    <form action={setFounderStatus} className="flex flex-wrap items-center gap-1.5">
      <Hidden item={item} />
      {FOUNDER_STEPS.map((s, i) => {
        const active = status === s.value;
        return (
          <ChoiceButton
            key={s.value}
            label={s.label}
            active={active}
            done={rank > i + 1}
            next={!skipped && rank === i}
            value={active ? (i === 0 ? "suggested" : FOUNDER_STEPS[i - 1].value) : s.value}
            title={active ? "Click again to undo" : rank > i + 1 ? `Move back to ${s.label}` : undefined}
          />
        );
      })}
      <ChoiceButton quiet label={skipped ? "Skipped" : "Skip"} active={skipped} value={skipped ? "suggested" : "skipped"} title={skipped ? "Click to put them back in To connect" : undefined} />
    </form>
  );
}

/** Save / Watched, then Skip. Clicking the chosen one puts it back to New. */
export function VideoStatusButtons({ item, status }: { item: ItemRef; status: string }) {
  const skipped = status === "skipped";
  return (
    <form action={setVideoStatus} className="flex flex-wrap items-center gap-1.5">
      <Hidden item={item} />
      {VIDEO_CHOICES.map((c) => (
        <ChoiceButton key={c.value} label={c.label} active={status === c.value} value={status === c.value ? "new" : c.value} />
      ))}
      <ChoiceButton quiet label={skipped ? "Skipped" : "Skip"} active={skipped} value={skipped ? "new" : "skipped"} />
    </form>
  );
}

/** The status word as a coloured pill, capitalised. */
export function LiveBadge({ status }: { status: string }) {
  return <Badge tone={toneForStatus(status)}>{statusLabel(status)}</Badge>;
}
