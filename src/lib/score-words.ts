/**
 * Lead scores in plain words, for Slack alerts and the app.
 *
 * Scoring (src/lib/score.ts): a lead has a tier (Hot, Warm, Grow, Park) and a
 * grade code like "A1" (Fit A-D, Intent 1-4). The stored fit (0-3) is the Fit
 * grade and signal (0-3) the Intent level, so a lead scored by hand gets a tier
 * and a code from the same grid.
 */
import { GROW_TRACK } from "./vocab";
import { gradeCode, gradeFromFit, levelFromSignal, TIER_HINT, tierFromScores, type Tier } from "./score";

type Side = "client" | "freelancer";
type Scored = { score: number; fit: number; signal: number; tier?: string | null; track?: string | null; side?: string };

/** The lead's tier: the stored one, else the grid's (Grow for accounts to grow). */
export function leadTier(l: Scored): Tier {
  if (l.tier === "Hot" || l.tier === "Warm" || l.tier === "Grow" || l.tier === "Park") return l.tier;
  if (l.track === GROW_TRACK) return "Grow";
  return tierFromScores(l.fit, l.signal);
}

/** One word for the whole score (old 0-6 scale, for places that only have the number). */
export function scoreWord(score: number): "Hot" | "Strong" | "Good" | "Weak" {
  return score >= 6 ? "Hot" : score >= 5 ? "Strong" : score >= 4 ? "Good" : "Weak";
}

/** "Hot lead (A1)", "Account to grow (A3)", ... */
export function scoreLabel(l: Scored | number): string {
  if (typeof l === "number") return `${scoreWord(l)} lead`;
  const tier = leadTier(l);
  const code = gradeCode(l.fit, l.signal);
  if (tier === "Grow") return `Account to grow (${code})`;
  if (tier === "Park") return `Parked lead (${code})`;
  return `${tier} lead (${code})`;
}

const FIT: Record<Side, string[]> = {
  client: ["not our customer", "weak fit", "good fit, one gap", "our kind of customer"],
  freelancer: ["not a fit", "weak fit", "good fit, one gap", "strong, relevant fit"],
};

const SIGNAL: Record<Side, string[]> = {
  client: ["no ask", "just a hint", "clear ask", "asking now, with details"],
  freelancer: ["no sign of interest", "just a hint", "shows interest", "clearly wants what we offer"],
};

function pick(words: string[], n: number): string {
  return words[Math.max(0, Math.min(3, Math.round(n || 0)))];
}

/** "Fit A, our kind of customer · Intent 1, asking now, with details" */
export function scoreReason(fit: number, signal: number, side: Side = "client"): string {
  if (side === "freelancer") {
    const text = `${pick(FIT[side], fit)} · ${pick(SIGNAL[side], signal)}`;
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  return `Fit ${gradeFromFit(fit)}, ${pick(FIT.client, fit)} · Intent ${levelFromSignal(signal)}, ${pick(SIGNAL.client, signal)}`;
}

/** What to do with a lead of this tier, in a few words. */
export function tierHint(tier: Tier): string {
  return TIER_HINT[tier];
}

/** Fit grade options for forms: value = stored fit (0-3). */
export const FIT_OPTIONS = [
  { value: "3", label: "Fit A · our kind of customer" },
  { value: "2", label: "Fit B · good fit, one gap" },
  { value: "1", label: "Fit C · weak fit" },
  { value: "0", label: "Fit D · not our customer" },
];
/** Intent level options for forms: value = stored signal (0-3). */
export const INTENT_OPTIONS = [
  { value: "3", label: "Intent 1 · asking now, with details" },
  { value: "2", label: "Intent 2 · clear ask" },
  { value: "1", label: "Intent 3 · just a hint" },
  { value: "0", label: "Intent 4 · no ask" },
];
