"use client";

/**
 * Small pop-up windows (native <dialog>): "Add lead", "Add person", "Put on
 * calendar", "Upload screenshots". Esc or a click outside closes them.
 *
 *   <ModalButton label="Add lead" title="Add a lead">{(close) => <Form onDone={close} />}</ModalButton>
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import { X } from "lucide-react";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./button";

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={clsx(
        "m-auto w-[calc(100vw-24px)] rounded-[16px] border-2 border-ink bg-paper p-0 text-ink shadow-[var(--shadow-sticker)] backdrop:bg-ink/40",
        wide ? "max-w-[720px]" : "max-w-[520px]",
      )}
    >
      {open ? (
        <div className="max-h-[85vh] overflow-y-auto">
          <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-2">
            <div className="min-w-0">
              <h2 className="font-display text-[19px] font-semibold tracking-[-0.01em]">{title}</h2>
              {description ? <p className="mt-0.5 text-[13.5px] text-muted">{description}</p> : null}
            </div>
            <button type="button" onClick={onClose} className="-mr-1 rounded-[8px] p-1.5 text-muted hover:bg-cream-deep hover:text-ink" aria-label="Close">
              <X size={18} />
            </button>
          </div>
          <div className="px-5 pt-2 pb-5">{children}</div>
        </div>
      ) : null}
    </dialog>
  );
}

/** A button that opens a modal. `children` gets a close() function. */
export function ModalButton({
  label,
  title,
  description,
  children,
  variant = "primary",
  size = "md",
  icon,
  wide,
  className,
}: {
  label: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children: (close: () => void) => ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className={buttonClass(variant, size, className)} onClick={() => setOpen(true)}>
        {icon}
        {label}
      </button>
      <Modal open={open} onClose={close} title={title} description={description} wide={wide}>
        {children(close)}
      </Modal>
    </>
  );
}
