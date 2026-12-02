/**
 * POST /api/agent/reply-draft — draft the public reply or LinkedIn DM for leads
 * already in the app. The hourly post check drafts one for every
 * new client lead from a public post; this is for testing the wording, filling
 * in leads that came in before, and the morning brief's catch-up. It also
 * writes a LinkedIn DM (under 300 characters) for client leads we reach by DM,
 * including ones with no public post (job listings, news).
 *
 * Body: { leadIds: number[] (1-20), save?: boolean (false), model?: "claude-haiku-5-5" | "claude-sonnet-5-5" | "claude-opus-5-5" }
 * - save false: returns the drafts and changes nothing (a dry run). Its Claude cost is still logged.
 * - save true: stores each draft on its lead (`replyDraft`), sets the next step
 *   "Post the public reply" when there isn't one, and notes it on the timeline. No Slack ping.
 * Skipped: leads on the second side (stored as "freelancer"), and leads we reach by email (they get an email draft instead).
 *
 * Or { missing: true }: draft every open client lead that has no message yet
 * (or one of the wrong kind), best first, as many as fit in the time; the
 * hourly post check does the same after each run. Saves them.
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { aiBudget, budgetMessage } from "@/lib/ai-budget";
import { aiEnabled } from "@/lib/ai";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { env } from "@/lib/env";
import { canDraftMessage, draftMissingMessages, draftReply, loadReplyPlaybook, logReplyCost, saveReplyDraft } from "@/lib/reply-draft";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Missing = z.object({ missing: z.literal(true), limit: z.number().int().min(1).max(20).optional() });
const Body = z.object({
  leadIds: z.array(z.number().int().positive()).min(1).max(20),
  save: z.boolean().optional().default(false),
  model: z.enum(["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]).optional(),
});

const CONCURRENCY = 4;
const BUDGET_MS = 50_000;

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  if (!aiEnabled()) return NextResponse.json({ error: "Claude API is not connected." }, { status: 503 });
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const missing = Missing.safeParse(body.data);
  if (missing.success) {
    const spendNow = await aiBudget();
    if (spendNow.over) return NextResponse.json({ error: budgetMessage(spendNow) }, { status: 429 });
    const r = await draftMissingMessages({ limit: missing.data.limit ?? 12, budgetMs: BUDGET_MS, actor: "claude" });
    return NextResponse.json({ ok: true, ...r });
  }
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Expected {leadIds: [1-20 lead ids], save?: boolean, model?: \"claude-haiku-5-5\" | \"claude-sonnet-5-5\" | \"claude-opus-5-5\"}." }, { status: 400 });
  }
  const { leadIds, save } = parsed.data;
  const model = parsed.data.model ?? env.replyModel;

  const spend = await aiBudget();
  if (spend.over) return NextResponse.json({ error: budgetMessage(spend) }, { status: 429 });

  const db = await getDb();
  const leads = await db.select().from(schema.leads).where(inArray(schema.leads.id, leadIds));
  const rows = await loadReplyPlaybook();

  type Row = { leadId: number; post: string; where?: string; reply?: string; tip?: string; saved?: boolean; skipped?: string; error?: string };
  const out: Row[] = [];
  for (const id of leadIds) if (!leads.some((l) => l.id === id)) out.push({ leadId: id, post: "", skipped: "No such lead." });

  const todo = leads.filter((l) => {
    const why = l.side !== "client" ? "Not a client lead." : !canDraftMessage(l) ? "We reach them by email: they get an email draft instead." : "";
    if (why) out.push({ leadId: l.id, post: l.signalLink, skipped: why });
    return !why;
  });

  const started = Date.now();
  let inTok = 0;
  let outTok = 0;
  let drafted = 0;
  let next = 0;
  const worker = async () => {
    while (next < todo.length && Date.now() - started < BUDGET_MS - 10_000) {
      const lead = todo[next++];
      const r = await draftReply(lead, rows, { model, timeoutMs: Math.max(8_000, BUDGET_MS - (Date.now() - started)) });
      if (r.usage) {
        inTok += r.usage.inputTokens;
        outTok += r.usage.outputTokens;
      }
      if (!r.ok) {
        out.push({ leadId: lead.id, post: lead.signalLink, error: r.error.slice(0, 200) });
        continue;
      }
      drafted += 1;
      let saved = false;
      if (save) {
        await saveReplyDraft(lead, r.text, "claude");
        saved = true;
      }
      out.push({ leadId: lead.id, post: lead.signalLink, where: r.draft.where, reply: r.draft.reply, tip: r.draft.tip, saved });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker));
  for (const l of todo) if (!out.some((o) => o.leadId === l.id)) out.push({ leadId: l.id, post: l.signalLink, skipped: "Out of time; send it again." });

  await logReplyCost(inTok, outTok, drafted, "claude", model);
  return NextResponse.json({ model, drafted, saved: save, tokens: { input: inTok, output: outTok }, drafts: out });
}
