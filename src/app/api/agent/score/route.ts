/**
 * POST /api/agent/score — the one rulebook, without saving anything (scoring
 * v2). The daily lead run sends each candidate's fact sheet and post
 * text here, so it knows the tier before it spends a paid lookup.
 * The GTM engine scores the lead again, with the same rules, when it is saved
 * through /api/ingest/leads, so the run never decides a score itself.
 *
 * Body: { items: [{ facts, text, postedAt?, stacked? }] } (1-50)
 *   text: the post or job text the quotes were copied from.
 *   postedAt: ISO date or YYYY-MM-DD (missing = treated as found today).
 * Reply: { results: [{ index, tier, grade, level, fitPoints, intentPoints, why, rejectReason?, parkReason?, quotesNotFound }] }
 * Auth: Bearer INGEST_API_KEY. Free: no Claude call.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { istDateTime } from "@/lib/dates";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { Facts } from "@/lib/facts-input";
import { quoteFound, scoreFacts, type LeadFacts } from "@/lib/score";

export const dynamic = "force-dynamic";

const Item = z.object({
  facts: Facts,
  text: z.string().max(8000).default(""),
  postedAt: z.string().trim().max(40).nullish(),
  stacked: z.boolean().optional(),
});

const Body = z.object({ items: z.array(z.unknown()).min(1).max(50) });

const QUOTES = ["budgetQuote", "scopeQuote", "deadlineQuote", "repeatQuote", "payEvidenceQuote", "stackedQuote"] as const;

function toDate(v: string | null | undefined): Date | null {
  if (!v) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? istDateTime(v, "09:00") : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: "Expected { items: [{ facts, text, postedAt?, stacked? }] } (1-50)." }, { status: 400 });

  const results = parsed.data.items.map((raw, index) => {
    const item = Item.safeParse(raw);
    if (!item.success) {
      return { index, error: item.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "item"}: ${i.message}`).join("; ") };
    }
    const facts = item.data.facts as LeadFacts;
    const text = item.data.text;
    const r = scoreFacts(facts, { text, postedAt: toDate(item.data.postedAt), stacked: item.data.stacked });
    const quotesNotFound = text.trim()
      ? QUOTES.filter((k) => (facts[k] ?? "").trim() && !quoteFound(facts[k], text))
      : [];
    return {
      index,
      tier: r.tier,
      grade: r.grade,
      level: r.level,
      fitPoints: r.fitPoints,
      intentPoints: r.intentPoints,
      why: r.why,
      rejectReason: r.rejectReason,
      parkReason: r.parkReason,
      quotesNotFound,
    };
  });
  return NextResponse.json({ results });
}
