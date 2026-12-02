"use client";

/**
 * A donut of one number's split by platform (Inbound dashboard, channel "All").
 * Each slice is a link to that platform's view: a real <a> (works without
 * JavaScript, focusable), with a client-side push so the switch is instant.
 */
import { useRouter } from "next/navigation";

export type DonutPart = { key: string; label: string; value: number; color: string; href: string; tip: string };

const GAP = 1.4; // in pathLength units (the ring is 100 long)

export function ShareDonut({ title, total, parts, size = 104 }: { title: string; total: string; parts: DonutPart[]; size?: number }) {
  const router = useRouter();
  const sum = parts.reduce((s, p) => s + (p.value > 0 ? p.value : 0), 0);
  const live = parts.filter((p) => p.value > 0);
  const lens = live.map((p) => (p.value / sum) * 100);
  const slices = live.map((p, i) => ({
    ...p,
    dash: live.length > 1 ? Math.max(0.4, lens[i] - GAP) : 100,
    offset: lens.slice(0, i).reduce((s, l) => s + l, 0),
  }));
  return (
    <figure className="flex min-w-0 flex-col items-center text-center">
      <div className="relative" style={{ width: size, height: size }}>
        <svg viewBox="0 0 100 100" className="h-full w-full" role="group" aria-label={`${title} by platform`}>
          <circle cx="50" cy="50" r="40" fill="none" stroke="var(--cream-deep)" strokeWidth="13" />
          {slices.map((s) => (
            <a
              key={s.key}
              href={s.href}
              aria-label={s.tip}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                router.push(s.href);
              }}
              className="cursor-pointer outline-none [&:focus-visible>circle]:stroke-[17] [&:hover>circle]:stroke-[17]"
            >
              <title>{s.tip}</title>
              <circle
                cx="50"
                cy="50"
                r="40"
                fill="none"
                pathLength={100}
                stroke={s.color}
                strokeWidth="13"
                strokeDasharray={`${s.dash} ${100 - s.dash}`}
                strokeDashoffset={-s.offset}
                transform="rotate(-90 50 50)"
              />
            </a>
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-display text-[17px] leading-none font-semibold text-ink">{sum > 0 ? total : "–"}</span>
        </div>
      </div>
      <figcaption className="mt-1.5 text-[12.5px] font-medium text-muted">{title}</figcaption>
    </figure>
  );
}
