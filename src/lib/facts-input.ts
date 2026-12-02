/**
 * The fact sheet as the daily lead run sends it, shared by
 * /api/ingest/leads and /api/agent/score. Lenient on purpose: a word the run
 * got slightly wrong becomes "unknown" (so it earns no points) instead of
 * failing the whole lead.
 */
import { z } from "zod";
import { ASK_TYPES, BUYERS, DEAL_SHAPES, IN_MARKET, POSTER_ROLES, RED_FLAGS, type LeadFacts } from "@/lib/score";
import { SERVICE_NAMES } from "@/lib/services";

/** One of `values` (any case), else `fallback`: a fact the run couldn't tell stays unknown. */
function lenient<T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) {
  return z.preprocess((v) => {
    const s = typeof v === "string" ? v.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
    return values.find((x) => x === s) ?? fallback;
  }, z.enum(values));
}
const quote = z
  .string()
  .nullish()
  .transform((v) => (v ?? "").trim().slice(0, 200));

/** The fact sheet. Unknown words become "unknown" rather than failing the lead. */
export const Facts = z.object({
  service: z
    .string()
    .nullish()
    .transform((v) => {
      const s = (v ?? "").trim().toLowerCase();
      return SERVICE_NAMES.find((n) => n.toLowerCase() === s) ?? "";
    }),
  serviceAsked: quote,
  buyer: lenient(BUYERS, "unknown"),
  posterRole: lenient(POSTER_ROLES, "unknown"),
  dealShape: lenient(DEAL_SHAPES, "unknown"),
  askType: lenient(ASK_TYPES, "none"),
  budget: z
    .number()
    .nullish()
    .transform((v) => (typeof v === "number" && v > 0 ? Math.round(v) : null)),
  budgetQuote: quote,
  scopeQuote: quote,
  deadlineQuote: quote,
  repeatQuote: quote,
  payEvidenceQuote: quote,
  stackedQuote: quote,
  replies: z
    .number()
    .nullish()
    .transform((v) => (typeof v === "number" && v >= 0 ? Math.round(v) : null)),
  redFlags: z
    .array(z.string())
    .nullish()
    .transform((v) => (v ?? []).map((x) => x.trim().toLowerCase()).filter((x): x is LeadFacts["redFlags"][number] => (RED_FLAGS as readonly string[]).includes(x))),
  inMarket: lenient(IN_MARKET, "unclear"),
});
