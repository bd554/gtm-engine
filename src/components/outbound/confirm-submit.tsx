"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { buttonClass } from "@/components/ui";

/**
 * A two-step submit button for actions that can't be undone (delete, opt out).
 * The first click asks; "Yes" submits the surrounding form. Must sit inside a <form>.
 */
export function ConfirmSubmit({
  label,
  question,
  confirmLabel = "Yes",
  variant = "ghost",
  size = "sm",
}: {
  label: string;
  question?: string;
  confirmLabel?: string;
  variant?: "outline" | "ghost" | "danger";
  size?: "sm" | "md";
}) {
  const [asking, setAsking] = useState(false);
  const { pending } = useFormStatus();

  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className={buttonClass(variant, size)}>
        {label}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {question ? <span className="text-[12.5px] text-ink-2">{question}</span> : null}
      <button type="submit" disabled={pending} className={buttonClass("danger", size)}>
        {pending ? "Working…" : confirmLabel}
      </button>
      <button type="button" onClick={() => setAsking(false)} disabled={pending} className={buttonClass("ghost", size)}>
        Cancel
      </button>
    </span>
  );
}
