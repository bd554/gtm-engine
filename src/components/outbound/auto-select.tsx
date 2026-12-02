"use client";

/**
 * A small dropdown that saves itself: picking an option submits its own form
 * to a server action (no Save button). Used for a lead's reach-out tag and a
 * Sent row's outcome.
 */
import clsx from "clsx";
import { useTransition } from "react";
import { Select, toast } from "@/components/ui";

export function AutoSelect({
  action,
  fields,
  name,
  value,
  options,
  label,
  className,
}: {
  action: (fd: FormData) => Promise<void>;
  /** Hidden fields sent along (e.g. { leadId: 12 }). */
  fields: Record<string, string | number>;
  name: string;
  value: string;
  options: readonly (string | { value: string; label: string })[];
  label: string;
  /** Width of the dropdown (default 150px). */
  className?: string;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <span className={clsx("inline-block shrink-0", className ?? "w-[150px]")}>
      <Select
        name={name}
        defaultValue={value}
        options={options}
        aria-label={label}
        title={label}
        disabled={pending}
        className={clsx("h-9 pr-9 text-[16px]! sm:h-8 sm:text-[13px]!", pending && "opacity-60")}
        onChange={(e) => {
          const fd = new FormData();
          for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
          fd.set(name, e.target.value);
          startTransition(async () => {
            try {
              await action(fd);
              toast("Saved");
            } catch {
              toast("Couldn't save that. Try again.", "bad");
            }
          });
        }}
      />
    </span>
  );
}
