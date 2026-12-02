import clsx from "clsx";
import type { ReactNode } from "react";
import { leadTier, scoreLabel, scoreWord, tierHint } from "@/lib/score-words";
import { gradeCode } from "@/lib/score";

export type Tone = "brand" | "ok" | "warn" | "bad" | "idle" | "ink" | "plain";

const tones: Record<Tone, string> = {
  brand: "bg-brand-soft text-brand",
  ok: "bg-ok-soft text-[#1d7a51]",
  warn: "bg-warn-soft text-[#8a5d00]",
  bad: "bg-bad-soft text-bad",
  idle: "bg-idle-soft text-ink-2",
  ink: "bg-ink text-white",
  plain: "border border-line text-ink-2 bg-paper",
};

export function Badge({ tone = "plain", children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={clsx(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium leading-5 whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Colour for any status word used across the app. */
export function toneForStatus(status: string): Tone {
  const s = status.toLowerCase();
  if (["won", "onboarded", "first deal", "posted", "sent", "connected", "watched", "lead", "verified", "ok", "active", "won", "done", "call booked", "call done", "talked"].includes(s)) return "ok";
  if (["replied", "demo done", "applied", "approved", "scheduled", "requested", "saved", "partial", "edited", "shot", "scripted"].includes(s)) return "brand";
  if (["contacted", "mql", "drafted", "unverified", "running", "new", "suggested", "idea"].includes(s)) return "warn";
  if (["lost", "bounced", "invalid", "opted out", "failed", "error", "not interested", "rejected", "stopped", "complaint"].includes(s)) return "bad";
  return "idle";
}

export function StatusPill({ status, className }: { status: string; className?: string }) {
  if (!status) return null;
  return (
    <Badge tone={toneForStatus(status)} className={className}>
      {status}
    </Badge>
  );
}

const dots: Record<Tone, string> = {
  brand: "bg-brand-ui",
  ok: "bg-ok",
  warn: "bg-warn",
  bad: "bg-bad",
  idle: "bg-idle",
  ink: "bg-ink",
  plain: "bg-line",
};

/**
 * Status as a coloured dot and a word (in the style of Linear): for lists,
 * where a row already has a tier pill. The full StatusPill stays for a lead's
 * own page. The word carries the meaning, so colour is never the only cue.
 */
export function StatusDot({ status, className }: { status: string; className?: string }) {
  if (!status) return null;
  return (
    <span className={clsx("inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap text-ink-2", className)}>
      <span className={clsx("size-2 shrink-0 rounded-full", dots[toneForStatus(status)])} aria-hidden />
      {status}
    </span>
  );
}

/**
 * A lead's score. With fit and signal (the scoring rulebook): the tier and its grade code,
 * "Hot · A1". With only the 0-6 number: a small meter and a word, as before.
 */
export function ScorePill({
  score,
  fit,
  signal,
  tier,
  track,
  className,
}: {
  score: number;
  fit?: number;
  signal?: number;
  tier?: string | null;
  track?: string | null;
  className?: string;
}) {
  if (typeof fit === "number" && typeof signal === "number") {
    const t = leadTier({ score, fit, signal, tier, track });
    const tone: Tone = t === "Hot" ? "bad" : t === "Warm" ? "warn" : t === "Grow" ? "brand" : "idle";
    const code = gradeCode(fit, signal);
    return (
      <Badge tone={tone} className={clsx("tabular-nums", className)} title={`${scoreLabel({ score, fit, signal, tier, track })}: ${tierHint(t)}. Fit ${code[0]} (A best), Intent ${code[1]} (1 best).`}>
        {t === "Grow" ? "Grow" : t}
        <span className="opacity-70">· {code}</span>
      </Badge>
    );
  }
  const tone: Tone = score >= 5 ? "ok" : score >= 4 ? "brand" : "idle";
  return (
    <Badge tone={tone} className={clsx("tabular-nums", className)} title={`${scoreLabel(score)} (score ${score} of 6)`}>
      <span aria-hidden className="flex gap-[2px]">
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className={clsx("h-2 w-[3px] rounded-full", i < score ? "bg-current" : "bg-current opacity-20")} />
        ))}
      </span>
      {scoreWord(score)}
    </Badge>
  );
}
