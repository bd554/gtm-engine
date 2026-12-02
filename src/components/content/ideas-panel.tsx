"use client";

/**
 * The ideas notepad next to the calendar: type an idea, press Enter, done.
 * Each idea can go on the calendar later ("Put on calendar", or drag it onto
 * a day). Click an idea's text to fix it.
 */
import { useOptimistic, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";
import clsx from "clsx";
import { CalendarPlus, Trash2 } from "lucide-react";
import { Badge, Button, Card, ShowMore, Textarea } from "@/components/ui";
import { addIdea, deletePost, updateHook } from "@/app/(app)/content/actions";
import { IconButton } from "./bits";
import { IDEA_MIME } from "./month-grid";
import { NETWORK_ERROR, submitOnEnter } from "./plan-forms";
import type { IdeaItem } from "./types";

export function IdeasPanel({ ideas, canEdit, onSchedule }: { ideas: IdeaItem[]; canEdit: boolean; onSchedule: (id: number) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [list, addOptimistic] = useOptimistic(ideas, (state, item: IdeaItem) => [item, ...state]);
  const [, start] = useTransition();

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText("");
    setError("");
    start(async () => {
      addOptimistic({ id: -Date.now(), text: t, added: "just now", by: "you", postAs: "", platform: "" });
      try {
        const r = await addIdea(t);
        if (!r.ok) {
          setError(r.error);
          setText(t);
        }
      } catch {
        setError(NETWORK_ERROR);
        setText(t);
      }
    });
  }

  return (
    <Card>
      <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-2">
        <h2 className="font-display text-[16.5px] font-semibold tracking-[-0.01em] text-ink">Ideas</h2>
        {list.length ? <Badge tone="idle">{list.length}</Badge> : null}
      </div>
      {canEdit ? (
        <form onSubmit={save} className="px-5 pb-4">
          <Textarea
            name="idea"
            aria-label="Write an idea"
            rows={2}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={submitOnEnter}
            placeholder="Write an idea…"
          />
          <p className="mt-1 text-[12px] text-muted">Enter saves. Shift + Enter for a new line.</p>
          {error ? <p className="mt-1 text-[12.5px] text-bad">{error}</p> : null}
        </form>
      ) : null}
      {list.length ? (
        <div className="divide-y divide-line/70 border-t border-line/70">
          <ShowMore initial={6} noun="more ideas">
            {list.map((idea) => (
              <IdeaRow key={idea.id} idea={idea} canEdit={canEdit} onSchedule={onSchedule} />
            ))}
          </ShowMore>
        </div>
      ) : (
        <p className="border-t border-line/70 px-5 py-4 text-[13px] text-muted">
          No ideas yet. Write one down when it comes to you, then put it on a day when you&apos;re ready.
        </p>
      )}
    </Card>
  );
}

function IdeaRow({ idea, canEdit, onSchedule }: { idea: IdeaItem; canEdit: boolean; onSchedule: (id: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const saved = idea.id > 0;
  const editable = canEdit && saved;

  function act(fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    setError("");
    start(async () => {
      try {
        const r = await fn();
        if (r.ok) after?.();
        else setError(r.error ?? NETWORK_ERROR);
      } catch {
        setError(NETWORK_ERROR);
      }
    });
  }

  function saveEdit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const t = String(new FormData(e.currentTarget).get("text") ?? "").trim();
    if (!t || t === idea.text) {
      setEditing(false);
      return;
    }
    act(() => updateHook(idea.id, t), () => setEditing(false));
  }

  function onEditKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      setEditing(false);
      return;
    }
    submitOnEnter(e);
  }

  return (
    <div
      draggable={editable && !editing}
      onDragStart={(e) => {
        e.dataTransfer.setData(IDEA_MIME, String(idea.id));
        e.dataTransfer.effectAllowed = "move";
      }}
      className={clsx("px-5 py-3", pending && "opacity-60", !saved && "opacity-70", editable && !editing && "cursor-grab active:cursor-grabbing")}
    >
      {editing ? (
        <form onSubmit={saveEdit}>
          <Textarea name="text" aria-label="Edit the idea" rows={3} maxLength={2000} defaultValue={idea.text} autoFocus onKeyDown={onEditKey} />
          <p className="mt-1 text-[12px] text-muted">Enter saves. Esc cancels.</p>
        </form>
      ) : editable ? (
        <button
          type="button"
          onClick={() => setEditing(true)}
          title="Click to edit"
          className="-my-1.5 block w-full cursor-text py-1.5 text-left text-[14px] leading-snug break-words whitespace-pre-line text-ink hover:text-brand-text"
        >
          {idea.text}
        </button>
      ) : (
        <p className="text-[14px] leading-snug break-words whitespace-pre-line text-ink">{idea.text}</p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        {canEdit && !confirm ? (
          <Button size="sm" variant="outline" disabled={!saved || pending} onClick={() => onSchedule(idea.id)}>
            <CalendarPlus className="h-3.5 w-3.5" aria-hidden /> Put on calendar
          </Button>
        ) : null}
        {!confirm ? (
          <span className="min-w-0 truncate text-[12px] text-muted">
            {idea.by ? `${idea.by.charAt(0).toUpperCase()}${idea.by.slice(1)} · ` : ""}
            {idea.added}
          </span>
        ) : null}
        {canEdit ? (
          confirm ? (
            <span className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[13px] text-ink-2">Delete this idea?</span>
              <Button size="sm" variant="danger" disabled={pending} onClick={() => act(() => deletePost(idea.id))}>
                Delete
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => setConfirm(false)}>
                Keep
              </Button>
            </span>
          ) : (
            <IconButton big className="-my-1 ml-auto" aria-label="Delete idea" title="Delete" disabled={!saved || pending} onClick={() => setConfirm(true)}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </IconButton>
          )
        ) : null}
      </div>
      {error ? <p className="mt-1 text-[12.5px] text-bad">{error}</p> : null}
    </div>
  );
}
