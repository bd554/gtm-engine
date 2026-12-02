import clsx from "clsx";

/**
 * A thin usage bar: brand blue, warn colour above 80%, bad at or over 100%.
 * With no limit it renders an empty track.
 */
export function Meter({ used, limit, className }: { used: number; limit: number | null; className?: string }) {
  const pct = limit && limit > 0 ? (used / limit) * 100 : null;
  const tone = pct === null ? "" : pct >= 100 ? "bg-bad" : pct > 80 ? "bg-warn" : "bg-brand";
  return (
    <div
      className={clsx("h-1.5 w-full overflow-hidden rounded-full bg-cream-deep", className)}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={limit ?? undefined}
      aria-valuenow={used}
    >
      {pct !== null ? <div className={clsx("h-full rounded-full", tone)} style={{ width: `${Math.min(100, Math.max(pct > 0 ? 2 : 0, pct))}%` }} /> : null}
    </div>
  );
}

/** Share used, for labels: "84%" (or "" with no limit). */
export function usedPct(used: number, limit: number | null): string {
  if (!limit || limit <= 0) return "";
  return `${Math.round((used / limit) * 100)}%`;
}
