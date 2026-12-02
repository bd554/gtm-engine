/**
 * Which halves of a day's brief have landed (pure, safe on server and client).
 * The morning founder brief and the daily lead run each post their own half
 * (lib/brief-types). A brief posted in one go is "whole".
 */
import { readParts } from "@/lib/brief-types";

export type PartsState = "whole" | "both" | "founder" | "leads";

export function partsState(raw: unknown): PartsState {
  const p = readParts(raw);
  if (p.founder && p.leads) return "both";
  if (p.founder) return "founder";
  if (p.leads) return "leads";
  return "whole";
}

/** One plain sentence when only one half is in, else "". `stillDue` (this morning) says when the other half lands; otherwise it says it didn't arrive. */
export function partsMessage(state: PartsState, stillDue: boolean): string {
  if (state === "founder") {
    return stillDue
      ? "The founder half is in. The lead half (new leads, headline and to-dos) lands after the daily lead run."
      : "Only the founder half arrived. The daily lead run didn't post.";
  }
  if (state === "leads") {
    return stillDue
      ? "The lead half is in. The founder half (inbox, people, news and the lesson) hasn't landed yet. It comes with the morning founder brief."
      : "Only the lead half arrived. The morning founder brief didn't post.";
  }
  return "";
}
