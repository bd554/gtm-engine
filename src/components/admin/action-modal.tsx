"use client";

/**
 * A button that opens a small pop-up form and runs a server action from it.
 * Server pages can use it (ModalButton needs a render function, which a server
 * page can't pass). The action returns { ok, message } or nothing:
 * - ok (or nothing): the pop-up closes, or shows the message when `stayOnSuccess`.
 * - not ok: the message shows in red and the fields keep what was typed.
 *
 *   <ActionModal label="Edit" title="Edit SnitchFeed" action={updateChannel}>
 *     <input type="hidden" name="id" value={c.id} />
 *     <Field label="How it works"><Input name="how" defaultValue={c.how} /></Field>
 *   </ActionModal>
 */
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { buttonClass, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Notice } from "@/components/ui/page";
import type { ActionResult } from "./types";

export function ActionModal({
  label,
  title,
  description,
  action,
  children,
  submitLabel = "Save",
  pendingText = "Saving…",
  variant = "outline",
  size = "sm",
  icon,
  wide,
  stayOnSuccess = false,
  ariaLabel,
  submitVariant = "primary",
  className,
}: {
  label: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action: (fd: FormData) => Promise<ActionResult | void>;
  children: ReactNode;
  submitLabel?: string;
  pendingText?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  wide?: boolean;
  /** Show the action's success message in the pop-up (with a Done button) instead of closing. */
  stayOnSuccess?: boolean;
  ariaLabel?: string;
  /** The pop-up's submit button: "danger" for delete / sign out confirmations. */
  submitVariant?: ButtonVariant;
  /** Extra classes for the button that opens the pop-up. */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ActionResult>(null);
  const [pending, start] = useTransition();

  const close = () => setOpen(false);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const r = (await action(fd)) ?? null;
      if (r && !r.ok) return setResult(r);
      if (stayOnSuccess && r?.message) return setResult(r);
      setResult(null);
      setOpen(false);
    });
  }

  const done = Boolean(result?.ok);

  return (
    <>
      <button
        type="button"
        aria-label={ariaLabel}
        title={ariaLabel}
        className={buttonClass(variant, size, className)}
        onClick={() => {
          setResult(null);
          setOpen(true);
        }}
      >
        {icon}
        {label}
      </button>
      {/* The pop-up may sit inside a right-aligned or no-wrap table cell: reset what it would inherit. */}
      <div className="contents text-left font-normal whitespace-normal">
        <Modal open={open} onClose={close} title={title} description={done ? undefined : description} wide={wide}>
          {done ? (
            <div className="space-y-4">
              <Notice tone="ok">{result?.message}</Notice>
              <button type="button" className={buttonClass("primary", "md")} onClick={close}>
                Done
              </button>
            </div>
          ) : (
            <form onSubmit={onSubmit}>
              <fieldset disabled={pending} className="m-0 min-w-0 space-y-4 border-0 p-0">
                {children}
              </fieldset>
              {result && !result.ok ? (
                <p role="alert" className="mt-3 text-[13px] text-bad">
                  {result.message}
                </p>
              ) : null}
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <button type="submit" disabled={pending} className={buttonClass(submitVariant, "md")}>
                  {pending ? pendingText : submitLabel}
                </button>
                <button type="button" onClick={close} className={buttonClass("ghost", "md")}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </Modal>
      </div>
    </>
  );
}
