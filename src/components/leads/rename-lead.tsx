"use client";
/**
 * Rename a lead for the team: a pencil next to the lead's
 * name opens a small box. The name is the team's own label ("Lead 12",
 * "Pune bakery"); emails still use the person's real name.
 */
import { useState } from "react";
import { Pencil } from "lucide-react";
import clsx from "clsx";
import { Input, SubmitButton, toast } from "@/components/ui";
import { renameLeadAction } from "./actions";

/** `className` styles the pencil only (the Leads table shows it on row hover). */
export function RenameLead({ leadId, label, placeholder, className }: { leadId: number; label: string; placeholder: string; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Rename this lead (for the team)"
        aria-label="Rename this lead"
        className={clsx("relative z-10 inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-cream hover:text-ink", className)}
      >
        <Pencil size={13} aria-hidden />
      </button>
    );
  }
  return (
    <form
      action={async (fd) => {
        await renameLeadAction(fd);
        setOpen(false);
        toast("Lead renamed");
      }}
      className="relative z-10 flex flex-wrap items-center gap-1.5"
    >
      <input type="hidden" name="leadId" value={leadId} />
      <Input name="label" defaultValue={label} placeholder={placeholder} aria-label="Lead name" maxLength={120} autoFocus className="h-9! w-[190px] sm:h-8! sm:text-[13px]!" />
      <SubmitButton size="sm" pendingText="Saving…">
        Save
      </SubmitButton>
      <button type="button" onClick={() => setOpen(false)} className="px-1.5 text-[13px] text-muted hover:text-ink">
        Cancel
      </button>
    </form>
  );
}
