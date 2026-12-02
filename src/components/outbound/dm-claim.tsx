"use client";

/**
 * Wrap the Copy button or the "Open post" link of a DM: clicking it tells the
 * others "Priya is on it", so two people don't send the same DM.
 * Recording it never blocks the copy or the link.
 */
import { useTransition, type ReactNode } from "react";
import { claimDm } from "./actions";

export function DmClaim({ leadId, enabled, children, className }: { leadId: number; enabled: boolean; children: ReactNode; className?: string }) {
  const [, startTransition] = useTransition();
  return (
    <span
      className={className ?? "inline-flex"}
      onClickCapture={() => {
        if (enabled) startTransition(() => claimDm(leadId));
      }}
    >
      {children}
    </span>
  );
}
