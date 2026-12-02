"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { buttonClass, Checkbox, Notice } from "@/components/ui";

/** What a form's server action sends back to show under the form. */
export type FormResult = {
  ok?: boolean;
  tone?: "info" | "warn" | "ok" | "bad";
  message?: string;
  link?: { href: string; label: string };
  /** Offer a checkbox (e.g. "Add anyway") that is sent with the next try. */
  retry?: { name: string; label: string };
};

export type FormAction = (prev: FormResult, fd: FormData) => Promise<FormResult>;

/**
 * A form that runs a server action and shows its result inline. It submits
 * through useActionState without React's automatic form reset, so what was
 * typed stays put when the server says no (`resetOnOk` clears it on success).
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel = "Saving…",
  variant = "primary",
  size = "md",
  resetOnOk = false,
  footer,
  className,
}: {
  action: FormAction;
  children?: ReactNode;
  submitLabel: ReactNode;
  pendingLabel?: string;
  variant?: "primary" | "accent" | "outline" | "ghost" | "danger";
  size?: "sm" | "md";
  resetOnOk?: boolean;
  footer?: ReactNode;
  className?: string;
}) {
  const [state, dispatch, pending] = useActionState<FormResult, FormData>(action, {});
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (resetOnOk && state.ok) ref.current?.reset();
  }, [state, resetOnOk]);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  }

  return (
    <form ref={ref} onSubmit={onSubmit} className={className}>
      {children}
      <div aria-live="polite">
        {state.message ? (
          <Notice tone={state.tone ?? (state.ok ? "ok" : "bad")} className="mt-4">
            {state.message}
            {state.link ? (
              <>
                {" "}
                <Link href={state.link.href} className="font-medium text-brand underline-offset-2 hover:underline">
                  {state.link.label}
                </Link>
              </>
            ) : null}
          </Notice>
        ) : null}
      </div>
      {state.retry ? <Checkbox name={state.retry.name} label={state.retry.label} className="mt-3" /> : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={buttonClass(variant, size)}>
          {pending ? pendingLabel : submitLabel}
        </button>
        {footer}
      </div>
    </form>
  );
}
