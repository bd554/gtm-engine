"use client";

import clsx from "clsx";
import { Check } from "lucide-react";
import { useFormStatus } from "react-dom";
import { buttonClass } from "@/components/ui/button";

/**
 * One button in a row of status buttons. All buttons in a form submit the same
 * action with their own `status` value; the chosen one is filled in (like a
 * picked ChoiceChip) and the clicked one shows it's working.
 *
 * Optional (steps like Sent request → Connected → Talked):
 * - `done`: an earlier step that's already behind them (a quiet tick);
 * - `next`: the step most likely to come next (a darker outline);
 * - `quiet`: a side choice such as Skip (greyer text until chosen).
 */
export function ChoiceButton({
  value,
  label,
  active,
  done = false,
  next = false,
  quiet = false,
  title,
}: {
  value: string;
  label: string;
  active: boolean;
  done?: boolean;
  next?: boolean;
  quiet?: boolean;
  title?: string;
}) {
  const { pending, data } = useFormStatus();
  const mine = pending && data?.get("status") === value;
  return (
    <button
      type="submit"
      name="status"
      value={value}
      disabled={pending}
      aria-pressed={active}
      title={title ?? (active ? "Click again to undo" : undefined)}
      // `!` so these win over the outline style's own border and text colours.
      className={buttonClass(
        "outline",
        "sm",
        clsx(
          "aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-white disabled:cursor-wait",
          (done || quiet) && !active && "text-ink-2!",
          next && !active && "border-ink!",
          mine && "animate-pulse",
        ),
      )}
    >
      {active || done ? <Check size={13} strokeWidth={2.5} aria-hidden /> : null}
      {label}
    </button>
  );
}
