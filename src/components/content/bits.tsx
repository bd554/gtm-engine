/**
 * Small display pieces for the content calendar and the Inbound dashboard
 * (server-safe: no hooks, usable from client components too).
 */
import clsx from "clsx";
import type { ComponentProps } from "react";
import type { SocialAccount } from "@/db/schema";
import { ownerLabel } from "@/lib/owners";
import { PLATFORM_LABEL } from "@/lib/vocab";

const PLATFORM_MARK: Record<string, string> = { linkedin: "in", instagram: "IG", x: "X" };

/** A small square with the platform's initials (no platform colours: one accent only). */
export function PlatformMark({ platform, small = false, className }: { platform: string; small?: boolean; className?: string }) {
  const label = PLATFORM_LABEL[platform] ?? (platform || "No account");
  return (
    <span
      title={label}
      aria-label={label}
      className={clsx(
        "inline-flex shrink-0 items-center justify-center bg-ink font-bold leading-none tracking-tight text-white",
        small ? "h-[15px] min-w-[15px] rounded-[4px] px-[2px] text-[8.5px]" : "h-[18px] min-w-[18px] rounded-[5px] px-[3px] text-[9.5px]",
        !platform && "bg-idle",
        className,
      )}
    >
      {PLATFORM_MARK[platform] ?? (platform ? platform.slice(0, 2).toUpperCase() : "?")}
    </span>
  );
}

/** "Sam", the company name, "Priya". */
export function ownerName(owner: string): string {
  return ownerLabel(owner);
}

/** "Sam on LinkedIn" style label, falling back to owner + platform. */
export function accountName(a: Pick<SocialAccount, "label" | "owner" | "platform">): string {
  return a.label || `${ownerName(a.owner)} on ${PLATFORM_LABEL[a.platform] ?? a.platform}`;
}

/**
 * A tiny icon-only control for tight spots (a calendar day's "+", an idea's
 * delete). The kit's smallest button is 32px, too big for a calendar cell.
 * Same look as the kit's modal close button.
 */
export function IconButton({ className, type = "button", big = false, ...props }: ComponentProps<"button"> & { big?: boolean }) {
  return (
    <button
      type={type}
      className={clsx(
        "inline-flex shrink-0 items-center justify-center rounded-[7px] text-muted hover:bg-cream-deep hover:text-ink disabled:opacity-50",
        big ? "h-8 w-8" : "h-6 w-6",
        className,
      )}
      {...props}
    />
  );
}
