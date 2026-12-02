/**
 * Small charts for the Inbound dashboard (inline SVG and plain divs, no chart
 * library, server-safe).
 *
 * Platform colours follow the one-accent rule: LinkedIn brand blue, Instagram
 * ink, X grey, any other platform a light blue. A platform keeps its colour
 * in every chart, whatever else is on screen, and is always named next to it
 * (legend, row or tooltip), so colour is never the only clue.
 */
import Link from "next/link";
import clsx from "clsx";
import { fmtDate } from "@/lib/dates";
import { fmtCompact, fmtNum } from "@/lib/format";
import { PLATFORM_LABEL } from "@/lib/vocab";

const MAIN_FILL: Record<string, string> = { linkedin: "var(--brand-ui)", instagram: "var(--ink)", x: "var(--idle)" };
const OTHER_FILLS = ["#9dbcfe", "#c9c2ba", "#5b8ffd"];

/** The fill for a platform. `others` is the sorted list of non-main platforms on screen, so extras keep one colour each. */
export function platformFill(platform: string, others: string[] = []): string {
  if (MAIN_FILL[platform]) return MAIN_FILL[platform];
  const i = Math.max(0, others.indexOf(platform));
  return OTHER_FILLS[i % OTHER_FILLS.length];
}

export function platformName(platform: string): string {
  return PLATFORM_LABEL[platform] ?? (platform ? platform.charAt(0).toUpperCase() + platform.slice(1) : "Other");
}

/** A small swatch for legends. */
export function Swatch({ color, className }: { color: string; className?: string }) {
  return <span aria-hidden className={clsx("inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]", className)} style={{ background: color }} />;
}

/** Day on top, month under it only where it changes, so ten weeks fit on a phone. */
function WeekAxis({ weeks }: { weeks: string[] }) {
  const last = weeks.length - 1;
  return (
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
  );
}

export type Series = { platform: string; values: (number | null)[] };

/**
 * Impressions per week, one stacked bar per week, a block per platform (2px
 * gaps). The total sits on top; weeks without numbers show "–" and no bar.
 * Legend chips link to that platform's view.
 */
export function StackedWeekBars({
  weeks,
  series,
  height = 132,
  label,
  legendHref,
}: {
  weeks: string[];
  series: Series[];
  height?: number;
  label: string;
  legendHref?: (platform: string) => string;
}) {
  const others = series.map((s) => s.platform).filter((p) => !MAIN_FILL[p]);
  const totals = weeks.map((_, i) => {
    let t: number | null = null;
    for (const s of series) {
      const v = s.values[i];
      if (typeof v === "number") t = (t ?? 0) + v;
    }
    return t;
  });
  const max = Math.max(0, ...totals.map((t) => t ?? 0));
  const last = weeks.length - 1;
  const shown = series.filter((s) => s.values.some((v) => typeof v === "number" && v > 0));
  return (
    <figure className="min-w-0">
      {series.length > 1 ? (
        <div className="mb-3 flex flex-wrap gap-x-3 gap-y-1.5">
          {series.map((s) => {
            const inner = (
              <>
                <Swatch color={platformFill(s.platform, others)} />
                {platformName(s.platform)}
              </>
            );
            const cls = "inline-flex items-center gap-1.5 text-[12.5px] text-ink-2";
            return legendHref ? (
              <Link key={s.platform} href={legendHref(s.platform)} className={clsx(cls, "hover:text-ink hover:underline")}>
                {inner}
              </Link>
            ) : (
              <span key={s.platform} className={cls}>
                {inner}
              </span>
            );
          })}
        </div>
      ) : null}
      <div className="flex items-end gap-1.5 border-b border-line pb-px" style={{ height }} role="img" aria-label={label}>
        {weeks.map((w, i) => {
          const t = totals[i];
          // Up to 80% of the column, leaving room for the total above the bar.
          const pct = t !== null && max > 0 ? Math.max(3, Math.round((t / max) * 80)) : 0;
          const parts = shown.map((s) => ({ platform: s.platform, v: s.values[i] ?? 0 })).filter((p) => p.v > 0);
          const tip = [`Week of ${fmtDate(w)}: ${t === null ? "no numbers" : `${fmtNum(t)} impressions`}`, ...parts.map((p) => `${platformName(p.platform)} ${fmtNum(p.v)}`)].join("\n");
          return (
            <div key={w} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={tip}>
              <span className={clsx("text-[10.5px] tabular-nums", i === last ? "font-semibold text-ink" : "text-ink-2")}>{t === null ? "–" : fmtCompact(t)}</span>
              {pct > 0 ? (
                <div className="flex w-full max-w-[40px] flex-col-reverse gap-[2px]" style={{ height: `${pct}%` }}>
                  {parts.map((p, j) => (
                    <div
                      key={p.platform}
                      className={clsx("min-h-[2px] w-full", j === parts.length - 1 && "rounded-t-[4px]")}
                      style={{ flexGrow: p.v, flexBasis: 0, background: platformFill(p.platform, others) }}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <WeekAxis weeks={weeks} />
    </figure>
  );
}

/**
 * Followers over the weeks: a 2px line with a dot per week that has a count,
 * the latest count printed at the end. Weeks before the first count are left
 * blank (never a made-up zero).
 */
export function FollowersLine({ weeks, values, label, height = 120 }: { weeks: string[]; values: (number | null)[]; label: string; height?: number }) {
  const known = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => typeof p.v === "number");
  if (!known.length) return null;
  const W = 300;
  const H = 100;
  // Room above and below the line for the first and latest counts.
  const padTop = 22;
  const padBottom = 24;
  const lo = Math.min(...known.map((p) => p.v));
  const hi = Math.max(...known.map((p) => p.v));
  const span = hi - lo || Math.max(1, hi * 0.1);
  const step = weeks.length > 1 ? W / weeks.length : W;
  const x = (i: number) => step * i + step / 2;
  const y = (v: number) => padTop + (H - padTop - padBottom) * (1 - (v - (hi === lo ? lo - span / 2 : lo)) / span);
  const path = known.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const firstPoint = known[0];
  const lastPoint = known[known.length - 1];
  return (
    <figure className="min-w-0">
      <div className="relative border-b border-line" style={{ height }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" role="img" aria-label={label}>
          <path d={path} fill="none" stroke="var(--brand-ui)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        {/* Dots and labels in HTML so they stay round and sharp however wide the card is. */}
        {known.map((p) => (
          <span
            key={p.i}
            title={`Week of ${fmtDate(weeks[p.i])}: ${fmtNum(p.v)} followers`}
            className={clsx("absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper", p.i === lastPoint.i ? "h-3 w-3 bg-brand-ui" : "h-2.5 w-2.5 bg-brand-ui/70")}
            style={{ left: `${(x(p.i) / W) * 100}%`, top: `${(y(p.v) / H) * 100}%` }}
          />
        ))}
        {firstPoint.i !== lastPoint.i ? (
          <span
            className="absolute -translate-x-1/2 text-[11.5px] tabular-nums text-muted"
            style={{ left: `${(x(firstPoint.i) / W) * 100}%`, top: `calc(${(y(firstPoint.v) / H) * 100}% ${lastPoint.v >= firstPoint.v ? "+ 6px" : "- 22px"})` }}
          >
            {fmtNum(firstPoint.v)}
          </span>
        ) : null}
        <span
          className="absolute -translate-x-full pr-2 text-[11.5px] font-semibold tabular-nums text-ink"
          style={{ left: `${(x(lastPoint.i) / W) * 100}%`, top: `calc(${(y(lastPoint.v) / H) * 100}% - 22px)` }}
        >
          {fmtNum(lastPoint.v)}
        </span>
      </div>
      <WeekAxis weeks={weeks} />
    </figure>
  );
}

/** A thin share bar (8px, rounded), for list rows. */
export function ShareBar({ share, color, className }: { share: number; color: string; className?: string }) {
  const pct = Math.max(0, Math.min(100, share * 100));
  return (
    <div className={clsx("h-2 w-full overflow-hidden rounded-full bg-cream-deep", className)} aria-hidden>
      {pct > 0 ? <div className="h-full rounded-full" style={{ width: `${Math.max(2, pct)}%`, background: color }} /> : null}
    </div>
  );
}
