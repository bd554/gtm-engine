"use client";

/**
 * Small client pieces for the Leads pages (the UI kit has no
 * "submit on change" select, so it lives here).
 */
import { startTransition, useActionState, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import clsx from "clsx";
import { Select, buttonClass, toast, type ButtonVariant } from "@/components/ui";
import type { FormAction, FormResult } from "./action-form";

function Pending({ children }: { children: (pending: boolean) => ReactNode }) {
  const { pending } = useFormStatus();
  return <>{children(pending)}</>;
}

/**
 * A dropdown that saves as soon as it changes (a lead's status or reach-out tag).
 * `hidden` fields go along with it (leadId...).
 */
export function AutoSubmitSelect({
  action,
  hidden,
  name,
  options,
  defaultValue,
  label,
  size = "md",
  disabled,
  className,
  savedText = "Saved",
}: {
  action: (fd: FormData) => Promise<void>;
  hidden: Record<string, string | number>;
  name: string;
  options: readonly (string | { value: string; label: string })[];
  defaultValue: string;
  label: string;
  size?: "sm" | "md";
  disabled?: boolean;
  className?: string;
  /** The toast once it has saved ("Status saved"). */
  savedText?: string;
}) {
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={ref}
      action={async (fd) => {
        try {
          await action(fd);
          toast(savedText);
        } catch {
          toast("Couldn't save that. Try again.", "bad");
        }
      }}
      className={clsx("relative", className)}
    >
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Pending>
        {(pending) => (
          <Select
            name={name}
            aria-label={label}
            title={label}
            options={options}
            defaultValue={defaultValue}
            disabled={disabled || pending}
            onChange={() => ref.current?.requestSubmit()}
            className={clsx(size === "sm" && "h-9! text-[16px]! sm:h-8! sm:text-[12.5px]!", pending && "opacity-60")}
          />
        )}
      </Pending>
    </form>
  );
}

/**
 * One button that runs a server action and shows its answer in a short line
 * beside it ("Checked 4 posts: 1 new lead…"). For actions with no fields.
 */
export function ActionButton({
  action,
  label,
  pendingLabel,
  variant = "outline",
  icon,
  disabled,
  title,
}: {
  action: FormAction;
  label: ReactNode;
  pendingLabel: string;
  variant?: ButtonVariant;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
}) {
  const [state, dispatch, pending] = useActionState<FormResult, FormData>(action, {});
  const tone = state.tone ?? (state.ok ? "ok" : "bad");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => dispatch(fd));
      }}
      className="flex flex-wrap items-center justify-end gap-2"
    >
      {state.message && !pending ? (
        <span
          aria-live="polite"
          className={clsx("max-w-[420px] text-[12.5px]", tone === "ok" ? "text-[#1d7a51]" : tone === "info" ? "text-muted" : tone === "warn" ? "text-[#8a5d00]" : "text-bad")}
        >
          {state.message}
        </span>
      ) : null}
      <button type="submit" disabled={pending || disabled} title={title} className={buttonClass(variant, "sm")}>
        {icon}
        {pending ? pendingLabel : label}
      </button>
    </form>
  );
}
