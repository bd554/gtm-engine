/**
 * POST /api/agent/curate-test — a side-by-side check before changing the
 * curation model. It takes posts the live model has already
 * judged (about half leads, half rejects), asks another model the very same
 * question with the very same prompt, and compares the answers.
 *
 * It saves nothing about the posts or leads. Its Claude cost is logged in
 * toolUsage ("anthropic", note "model test"), like any other Claude call.
 * Posts rejected as too old are skipped (Claude never saw them).
 *
 * Body: { model: "claude-haiku-5-5" | "claude-sonnet-5-5" | "claude-opus-5-5", limit?: 1-40 (30), ids?: number[] }
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { and, desc, eq, inArray, notLike } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { aiEnabled, estimateCostUsd, parseWithClaude } from "@/lib/ai";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { getSetting } from "@/lib/settings";
import { buildPrompt, buildSystemPrompt, clientLeadTypes, toFacts, verdictSchema } from "@/lib/curate";
import { scoreFacts } from "@/lib/score";
import { todayIST } from "@/lib/dates";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({
  model: z.enum(["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]),
  limit: z.number().int().min(1).max(40).optional().default(30),
  ids: z.array(z.number().int().positive()).max(40).optional(),
});

const CONCURRENCY = 6;
const BUDGET_MS = 50_000;

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  if (!aiEnabled()) return NextResponse.json({ error: "Claude API is not connected." }, { status: 503 });
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Expected {model: "claude-haiku-5-5" | "claude-sonnet-5-5" | "claude-opus-5-5", limit?: 1-40, ids?: [...]}.' }, { status: 400 });
  }
  const { model, limit, ids } = parsed.data;
  const db = await getDb();
  const sg = schema.signals;

  // Posts Claude already judged: leads (incl. duplicates of a lead) and rejects, newest first.
  const judged = and(notLike(sg.verdict, "Too old%"), notLike(sg.verdict, "Claude:%"));
  const pick = async (statuses: string[], n: number) =>
    db
      .select()
      .from(sg)
      .where(and(inArray(sg.status, statuses), judged, ...(ids?.length ? [inArray(sg.id, ids)] : [])))
      .orderBy(desc(sg.processedAt), desc(sg.id))
      .limit(n);
  const leadsPart = await pick(["lead", "duplicate"], ids?.length ? 40 : Math.ceil(limit / 2));
  const rejectsPart = await pick(["rejected"], ids?.length ? 40 : limit - leadsPart.length);
  const batch = [...leadsPart, ...rejectsPart].slice(0, limit);
  if (!batch.length) return NextResponse.json({ error: "No judged posts to test with." }, { status: 404 });

  const leadIds = batch.map((s) => s.leadId).filter((n): n is number => typeof n === "number");
  const leadRows = leadIds.length
    ? await db.select({ id: schema.leads.id, side: schema.leads.side, fit: schema.leads.fit, signal: schema.leads.signal }).from(schema.leads).where(inArray(schema.leads.id, leadIds))
    : [];
  const leadById = new Map(leadRows.map((l) => [l.id, l]));

  const leadTypes = await db
    .select()
    .from(schema.playbook)
    .where(eq(schema.playbook.kind, "lead_type"))
    .orderBy(schema.playbook.sortOrder, schema.playbook.id);
  const clientTypes = clientLeadTypes(leadTypes);
  const lessons = await getSetting("curation.lessons");
  const system = buildSystemPrompt(clientTypes, Array.isArray(lessons) ? lessons : []);
  const answerSchema = verdictSchema(clientTypes.map((t) => t.title).filter(Boolean));

  const started = Date.now();
  let inputTokens = 0;
  let outputTokens = 0;
  type Row = {
    id: number;
    source: string;
    post: string;
    before: { decision: string; fit: number | null; signal: number | null; verdict: string };
    after: { decision: string; hiring: boolean; inMarket: string; fit: number; signal: number; tier: string; why: string; reason: string } | { error: string };
    agree: boolean | null;
  };
  const rows: Row[] = new Array(batch.length);

  let next = 0;
  const worker = async () => {
    while (next < batch.length && Date.now() - started < BUDGET_MS) {
      const i = next++;
      const sig = batch[i];
      const lead = sig.leadId ? leadById.get(sig.leadId) : undefined;
      const beforeDecision = sig.status === "rejected" ? "reject" : lead?.side === "freelancer" ? "freelancer_lead" : "client_lead";
      const before = { decision: beforeDecision, fit: lead?.fit ?? null, signal: lead?.signal ?? null, verdict: sig.verdict.slice(0, 200) };
      const base = { id: sig.id, source: sig.source, post: (sig.title || sig.text).replace(/\s+/g, " ").slice(0, 160), before };
      const answer = await parseWithClaude({
        schema: answerSchema,
        system,
        prompt: buildPrompt(sig),
        effort: "low",
        model,
        timeoutMs: Math.max(5_000, BUDGET_MS - (Date.now() - started)),
      });
      if (answer.usage) {
        inputTokens += answer.usage.inputTokens;
        outputTokens += answer.usage.outputTokens;
      }
      if (!answer.ok) {
        rows[i] = { ...base, after: { error: answer.error.slice(0, 200) }, agree: null };
        continue;
      }
      const v = answer.value;
      const text = `${sig.title}\n${sig.text}`;
      const sc = scoreFacts(toFacts(v), { text, postedAt: sig.postedAt ?? sig.createdAt });
      const afterDecision = v.decision === "reject" || v.inMarket === "no" || sc.tier === "Reject" ? "reject" : v.decision;
      rows[i] = {
        ...base,
        after: { decision: afterDecision, hiring: v.hiring, inMarket: v.inMarket, fit: sc.fit, signal: sc.signal, tier: sc.tier, why: sc.why.slice(0, 220), reason: v.reason.slice(0, 220) },
        agree: (afterDecision === "reject") === (beforeDecision === "reject"),
      };
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, worker));

  const done = rows.filter((r): r is Row => Boolean(r));
  const judgedRows = done.filter((r) => r.agree !== null);
  const wasLead = judgedRows.filter((r) => r.before.decision !== "reject");
  const wasReject = judgedRows.filter((r) => r.before.decision === "reject");
  const after = (r: Row) => ("decision" in r.after ? r.after : null);
  const scoreGaps = wasLead
    .map((r) => {
      const a = after(r);
      return a && a.decision !== "reject" && r.before.fit !== null && r.before.signal !== null
        ? Math.abs(a.fit + a.signal - (r.before.fit + r.before.signal))
        : null;
    })
    .filter((n): n is number => n !== null);
  const costUsd = Math.round(estimateCostUsd(inputTokens, outputTokens, model) * 10_000) / 10_000;

  if (inputTokens || outputTokens) {
    await db.insert(schema.toolUsage).values({
      date: todayIST(),
      tool: "anthropic",
      used: costUsd,
      notes: `model test: ${model} on ${done.length} signals (${inputTokens} in / ${outputTokens} out tokens)`,
      createdBy: "claude",
    });
  }

  return NextResponse.json({
    model,
    tested: done.length,
    notReached: batch.length - done.length,
    errors: done.filter((r) => r.agree === null).length,
    agreeLeadOrReject: judgedRows.filter((r) => r.agree).length,
    of: judgedRows.length,
    leadsKept: wasLead.filter((r) => r.agree).length,
    leadsBefore: wasLead.length,
    rejectsKept: wasReject.filter((r) => r.agree).length,
    rejectsBefore: wasReject.length,
    sameSide: wasLead.filter((r) => after(r)?.decision === r.before.decision).length,
    scoreWithin1: scoreGaps.filter((g) => g <= 1).length,
    scoresCompared: scoreGaps.length,
    tokens: { input: inputTokens, output: outputTokens },
    costUsd,
    perPostUsd: done.length ? Math.round((costUsd / done.length) * 1_000_000) / 1_000_000 : 0,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    rows: done,
  });
}
