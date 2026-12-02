/**
 * A small bar chart (plain divs, no chart library): one bar per week, brand
 * blue, this week darker. Weeks with no numbers show "–" and no bar (never a
 * made-up zero).
 */
import clsx from "clsx";
import { fmtDate } from "@/lib/dates";
import { fmtCompact, fmtNum } from "@/lib/format";

export function WeekBars({ weeks, values, height = 120, label }: { weeks: string[]; values: (number | null)[]; height?: number; label: string }) {
  const max = Math.max(0, ...values.map((v) => v ?? 0));
  const last = weeks.length - 1;
  return (
    <figure className="min-w-0">
      <div className="flex items-end gap-1.5 border-b border-line pb-px" style={{ height }} role="img" aria-label={label}>
        {values.map((v, i) => {
          // Up to 80% of the column, leaving room for the number above the bar.
          const pct = v !== null && max > 0 ? Math.max(3, Math.round((v / max) * 80)) : 0;
          return (
            <div
              key={weeks[i]}
              className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
              title={`Week of ${fmtDate(weeks[i])}: ${v === null ? "no numbers" : `${fmtNum(v)} impressions`}`}
            >
              <span className={clsx("text-[10.5px] tabular-nums", i === last ? "font-semibold text-ink" : "text-ink-2")}>{v === null ? "–" : fmtCompact(v)}</span>
              <div className={clsx("w-full max-w-[40px] rounded-t-[4px]", i === last ? "bg-brand-ui" : "bg-brand-ui/45")} style={{ height: `${pct}%` }} />
            </div>
          );
        })}
      </div>
      {/* Day on top, month under it only where it changes, so ten weeks fit on a phone. */}
      <div className="mt-1 flex gap-1.5" aria-hidden>
        {weeks.map((w, i) => {
          const [day, mon] = fmtDate(w).split(" ");
          const newMonth = i === 0 || w.slice(0, 7) !== weeks[i - 1].slice(0, 7);
          return (
            <span key={w} className={clsx("min-w-0 flex-1 text-center text-[10.5px] leading-tight", i === last ? "font-semibold text-ink" : "text-muted")}>
              <span className="block">{day}</span>
              <span className="block">{newMonth ? mon : "\u00a0"}</span>
            </span>
          );
        })}
      </div>
    </figure>
  );
}
