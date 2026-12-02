"use client";

/**
 * A button that opens a read-only pop-up. Unlike ModalButton it takes plain
 * children, so a server page can put server-rendered content in it
 * (e.g. the automated runs table on Tools & credits).
 */
import { useState, type ReactNode } from "react";
import { buttonClass, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

export function InfoModal({
  label,
  title,
  description,
  children,
  variant = "outline",
  size = "md",
  icon,
  wide = true,
}: {
  label: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  wide?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={buttonClass(variant, size)} onClick={() => setOpen(true)}>
        {icon}
        {label}
      </button>
      {/* The pop-up may sit inside a right-aligned or no-wrap table cell: reset what it would inherit. */}
      <div className="contents text-left font-normal whitespace-normal">
        <Modal open={open} onClose={() => setOpen(false)} title={title} description={description} wide={wide}>
          {children}
        </Modal>
      </div>
    </>
  );
}
