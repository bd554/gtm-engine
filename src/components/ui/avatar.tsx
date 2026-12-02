import clsx from "clsx";
import { Sparkles, UserRound } from "lucide-react";

/**
 * A person's round initial, the same colour for them everywhere (lead owners,
 * team activity, who sent what). "Claude" and the engine get a sparkle.
 * No grey tone: grey reads as "nobody" (that's the dashed circle).
 */
const TONES = [
  "bg-brand-soft text-brand-text",
  "bg-ok-soft text-ok",
  "bg-warn-soft text-warn",
  "bg-bad-soft text-bad",
];

function toneFor(key: string): string {
  let h = 0;
  for (const ch of key.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

export function Avatar({
  name,
  size = "md",
  bot = false,
  className,
  title,
}: {
  /** Display name ("Sam", "Priya Sharma"). Empty = nobody. */
  name: string;
  size?: "sm" | "md";
  /** Claude or the GTM engine itself. */
  bot?: boolean;
  className?: string;
  title?: string;
}) {
  const dims = size === "sm" ? "h-6 w-6 text-[11px]" : "h-8 w-8 text-[13px]";
  if (bot) {
    return (
      <span title={title ?? name} className={clsx("inline-flex shrink-0 items-center justify-center rounded-full bg-ink text-paper", dims, className)}>
        <Sparkles size={size === "sm" ? 12 : 15} aria-hidden />
        <span className="sr-only">{name}</span>
      </span>
    );
  }
  if (!name.trim()) {
    // Nobody yet: an empty dashed circle.
    return (
      <span title={title ?? "Nobody yet"} className={clsx("inline-flex shrink-0 items-center justify-center rounded-full border border-dashed border-muted/60 text-muted", dims, className)}>
        <UserRound size={size === "sm" ? 12 : 15} aria-hidden />
        <span className="sr-only">Nobody</span>
      </span>
    );
  }
  const initial = name.trim().charAt(0).toUpperCase();
  return (
    <span
      title={title ?? name}
      className={clsx("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", dims, toneFor(name), className)}
    >
      <span aria-hidden>{initial}</span>
      <span className="sr-only">{name}</span>
    </span>
  );
}
