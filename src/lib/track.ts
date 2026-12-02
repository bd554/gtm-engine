/**
 * Accounts to grow: high-fit businesses with no ask yet. API fields shared by the ingest and agent
 * routes, so "grow", "Account to grow" and "" all read the same.
 */
import { z } from "zod";
import { GROW_TRACK, REPEAT_POTENTIAL } from "./vocab";

export function normTrack(v: unknown): string | undefined {
  if (v === null || v === undefined) return undefined;
  const s = String(v).trim().toLowerCase();
  if (!s || s === "lead" || s === "leads") return "";
  return s === "grow" || s === GROW_TRACK.toLowerCase() || s === "accounts to grow" ? GROW_TRACK : undefined;
}

export function normRepeat(v: unknown): string | undefined {
  if (v === null || v === undefined) return undefined;
  const s = String(v).trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!s) return "";
  return REPEAT_POTENTIAL.find((r) => r.toLowerCase().replace(/\s+/g, "-") === s);
}

// `.optional()` last: with zod 4 a transformed field is otherwise required, which
// would refuse every lead sent without track and repeatPotential.
export const trackField = z
  .unknown()
  .refine((v) => v === null || v === undefined || normTrack(v) !== undefined, 'Use "Account to grow" (or "grow"), or "" for a normal lead.')
  .transform((v) => normTrack(v))
  .optional();

export const repeatField = z
  .unknown()
  .refine((v) => v === null || v === undefined || normRepeat(v) !== undefined, `Use one of: ${REPEAT_POTENTIAL.join(", ")}, or "".`)
  .transform((v) => normRepeat(v))
  .optional();
