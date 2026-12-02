"use client";

import clsx from "clsx";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import type { ActionResult } from "./types";

/**
 * A form that runs a server action and shows its message inline
 * ("Saved." / "That address doesn't look like an email."). Fields keep what
 * was typed when the action says no; `resetOnSuccess` clears them after a yes.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess = false,
  pendingText = "Saving…",
}: {
  action: (fd: FormData) => Promise<ActionResult>;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  pendingText?: string;
}) {
  const [result, setResult] = useState<ActionResult>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    startTransition(async () => {
      const r = await action(fd);
      setResult(r);
      if (r?.ok && resetOnSuccess) form.reset();
    });
  }

  return (
    <form onSubmit={onSubmit} className={className}>
      <fieldset disabled={pending} className="m-0 min-w-0 border-0 p-0">
        {children}
      </fieldset>
      <p aria-live="polite" className={clsx("mt-2 min-h-5 text-[13px]", result?.ok ? "text-[#1d7a51]" : "text-bad", pending && "text-muted")}>
        {pending ? pendingText : (result?.message ?? "")}
      </p>
    </form>
  );
}
