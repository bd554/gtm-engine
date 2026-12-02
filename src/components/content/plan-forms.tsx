"use client";

/**
 * The two quick forms on the content calendar: "Plan a post" (hook, who,
 * where, day) and "Put on calendar" for an idea (day, who, where). Plus the
 * small shared pieces: the Me / company and platform chips, Enter-to-save,
 * and a collapsed section.
 */
import { useEffect, useRef, useState, useTransition, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ChevronRight } from "lucide-react";
import { Button, Checkbox, ChoiceChips, Field, Input, Notice, Textarea } from "@/components/ui";
import { business } from "@/config/business";
import { planPost, scheduleIdea } from "@/app/(app)/content/actions";
import type { PostAs } from "./types";

export type Choice = { postAs: PostAs; platform: string };

export const POST_AS_OPTIONS = [
  { value: "me", label: "Me" },
  { value: "company", label: business.company.name },
];

export const PLATFORM_OPTIONS = [
  { value: "linkedin", label: "LinkedIn" },
  { value: "instagram", label: "Instagram" },
  { value: "x", label: "X" },
];

export const NETWORK_ERROR = "That didn't save. Check your connection and try again.";

/** In a textarea: Enter saves the form, Shift + Enter is a new line. */
export function submitOnEnter(e: KeyboardEvent<HTMLTextAreaElement>) {
  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

/** Focus a field once its pop-up has opened (the dialog moves focus to its first button when it opens). */
export function useFocusOnOpen(ref: RefObject<HTMLTextAreaElement | HTMLInputElement | null>) {
  useEffect(() => {
    const t = requestAnimationFrame(() => ref.current?.focus());
    return () => cancelAnimationFrame(t);
  }, [ref]);
}

/** Choice from a submitted form, for remembering what was picked last. */
export function choiceFrom(fd: FormData, fallback: Choice): Choice {
  const postAs = fd.get("postAs") === "company" ? "company" : fd.get("postAs") === "me" ? "me" : fallback.postAs;
  const platform = typeof fd.get("platform") === "string" && fd.get("platform") ? String(fd.get("platform")) : fallback.platform;
  return { postAs, platform };
}

/** "Post as" (Me / company) and "Platform" (LinkedIn / Instagram / X). */
export function WhoWhere({ choice, required = true }: { choice: { postAs: PostAs | ""; platform: string }; required?: boolean }) {
  return (
    <div className="space-y-4">
      <Field label="Post as">
        <ChoiceChips name="postAs" options={POST_AS_OPTIONS} defaultValue={choice.postAs} required={required} />
      </Field>
      <Field label="Platform">
        <ChoiceChips name="platform" options={PLATFORM_OPTIONS} defaultValue={choice.platform} required={required} />
      </Field>
    </div>
  );
}

/** A collapsed section ("More", "Numbers") with a one-line hint next to its title. */
export function Disclosure({ title, hint, children, defaultOpen = false }: { title: ReactNode; hint?: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="group rounded-[12px] border border-line" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-[13.5px] select-none [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90" aria-hidden />
        <span className="font-semibold text-ink">{title}</span>
        {hint ? <span className="min-w-0 truncate text-muted">{hint}</span> : null}
      </summary>
      <div className="border-t border-line px-4 py-4">{children}</div>
    </details>
  );
}

/** "Plan a post": only the hook, who, where and the day. */
export function PlanForm({ date, choice, today, onDone }: { date: string; choice: Choice; today: string; onDone: (c: Choice) => void }) {
  const [day, setDay] = useState(date);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const hookRef = useRef<HTMLTextAreaElement>(null);
  useFocusOnOpen(hookRef);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    start(async () => {
      try {
        const r = await planPost(fd);
        if (r.ok) onDone(choiceFrom(fd, choice));
        else setError(r.error);
      } catch {
        setError(NETWORK_ERROR);
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Field label="Idea or hook" htmlFor="plan-hook">
        <Textarea
          ref={hookRef}
          id="plan-hook"
          name="hook"
          rows={2}
          maxLength={2000}
          required
          placeholder="The first line people see"
          onKeyDown={submitOnEnter}
        />
      </Field>
      <WhoWhere choice={choice} />
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <Field label="Day" htmlFor="plan-date" className="w-full sm:w-48">
          <Input id="plan-date" name="date" type="date" required value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        {day && day <= today ? <Checkbox name="posted" label="Already posted" /> : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Plan post"}
        </Button>
        <span className="text-[12.5px] text-muted">Enter saves. Shift + Enter for a new line.</span>
      </div>
    </form>
  );
}

/** "Put on calendar" for an idea: the day, who and where. */
export function ScheduleForm({
  ideaId,
  date,
  choice,
  onDone,
}: {
  ideaId: number;
  date: string;
  choice: Choice;
  onDone: (c: Choice) => void;
}) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const dateRef = useRef<HTMLInputElement>(null);
  useFocusOnOpen(dateRef);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    start(async () => {
      try {
        const r = await scheduleIdea(fd);
        if (r.ok) onDone(choiceFrom(fd, choice));
        else setError(r.error);
      } catch {
        setError(NETWORK_ERROR);
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <input type="hidden" name="id" value={ideaId} />
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Field label="Day" htmlFor="schedule-date" className="sm:w-48">
        <Input ref={dateRef} id="schedule-date" name="date" type="date" required defaultValue={date} />
      </Field>
      <WhoWhere choice={choice} />
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Put on calendar"}
      </Button>
    </form>
  );
}
