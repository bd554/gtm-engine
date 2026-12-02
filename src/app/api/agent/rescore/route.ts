/**
 * POST /api/agent/rescore — score existing client leads with the v2 rules.
 * For each lead, the post check reads its post again (same
 * prompt and fact sheet as the hourly check), and the one rulebook
 * (src/lib/score.ts) gives the tier. With `apply: false` (the default) it only
 * shows the before and after; with `apply: true` it saves the score and moves
 * the lead (Reject → Lost, Park → Parked, Grow → Accounts to grow, Hot or Warm
 * → out of Parked). Leads already contacted keep their status. `reopenLost`
 * names Lost leads allowed to come back when they now rate Hot, Warm or Grow.
 *
 * Body: { ids?: number[] (max 20), apply?: boolean, reopenLost?: number[] }
 *   Without ids: the next 20 open client leads (New, MQL, Parked) not yet on v2.
 * Auth: Bearer INGEST_API_KEY. Claude cost goes to toolUsage like the post check.
 */
import { NextResponse } from "next/server";
import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { Signal } from "@/db/schema";
import { aiEnabled, estimateCostUsd, parseWithClaude } from "@/lib/ai";
import { aiBudget, budgetMessage } from "@/lib/ai-budget";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { buildPrompt, buildSystemPrompt, clientLeadTypes, toFacts, verdictSchema } from "@/lib/curate";
import { istDateTime, todayIST } from "@/lib/dates";
import { env } from "@/lib/env";
import { applyScore } from "@/lib/leads";
import { askKind, gradeCode } from "@/lib/score";
import { business } from "@/config/business";
import { getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({
  ids: z.array(z.number().int().positive()).max(20).optional(),
  apply: z.boolean().optional().default(false),
  reopenLost: z.array(z.number().int().positive()).max(50).optional().default([]),
});

const CONCURRENCY = 5;
const BUDGET_MS = 50_000;

const SOURCE_KEY: Record<string, string> = { SnitchFeed: "snitchfeed", F5Bot: "f5bot", AyeWatch: "ayewatch", "Google Alerts": "google-alerts" };

function platformOf(link: string): string {
  const l = link.toLowerCase();
  if (l.includes("linkedin.com")) return "linkedin";
  if (l.includes("reddit.com")) return "reddit";
  if (/(^|\/\/|\.)(x|twitter)\.com/.test(l)) return "x";
  return "web";
}

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  if (!aiEnabled()) return NextResponse.json({ error: "Claude API is not connected." }, { status: 503 });
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data ?? {});
  if (!parsed.success) return NextResponse.json({ error: "Expected { ids?: number[] (max 20), apply?: boolean, reopenLost?: number[] }." }, { status: 400 });
  const { ids, apply, reopenLost } = parsed.data;
  const spend = await aiBudget();
  if (spend.over) return NextResponse.json({ error: budgetMessage(spend) }, { status: 429 });

  const db = await getDb();
  const L = schema.leads;
  const leads = ids?.length
    ? await db.select().from(L).where(and(inArray(L.id, ids), eq(L.side, "client")))
    : await db
        .select()
        .from(L)
        .where(and(eq(L.side, "client"), eq(L.archived, false), inArray(L.status, ["New", "MQL", "Parked"]), ne(L.scoreVersion, "v2")))
        .orderBy(L.id)
        .limit(20);
  if (!leads.length) return NextResponse.json({ rows: [], note: "No leads to score." });

  const leadTypes = await db.select().from(schema.playbook).where(eq(schema.playbook.kind, "lead_type")).orderBy(schema.playbook.sortOrder, schema.playbook.id);
  const clientTypes = clientLeadTypes(leadTypes);
  const lessons = await getSetting("curation.lessons");
  const system = buildSystemPrompt(clientTypes, Array.isArray(lessons) ? lessons : []);
  const answerSchema = verdictSchema(clientTypes.map((t) => t.title).filter(Boolean));

  type Row = {
    id: number;
    who: string;
    status: string;
    before: string;
    after?: string;
    tier?: string;
    why?: string;
    move?: string;
    aiDecision?: string;
    error?: string;
  };
  const rows: Row[] = [];
  const started = Date.now();
  let inTok = 0;
  let outTok = 0;
  let calls = 0;
  let next = 0;
  const worker = async () => {
    while (next < leads.length && Date.now() - started < BUDGET_MS - 8_000) {
      const lead = leads[next++];
      const row: Row = {
        id: lead.id,
        who: [lead.company, lead.name].filter(Boolean).join(" · ").slice(0, 80) || `Lead #${lead.id}`,
        status: lead.status,
        before: `${lead.score} (${gradeCode(lead.fit, lead.signal)})`,
      };
      rows.push(row);
      if (!lead.signalText.trim()) {
        row.error = "No post text to read.";
        continue;
      }
      const author = /Author: ([^.]+?)(?: https?:\/\/\S+)?\./.exec(lead.notes)?.[1] ?? lead.name;
      const posted = lead.signalDate ? istDateTime(lead.signalDate, "09:00") : lead.createdAt;
      const sig = {
        id: 0,
        source: SOURCE_KEY[lead.source] ?? "other",
        platform: platformOf(lead.signalLink),
        externalId: "",
        url: lead.signalLink,
        author,
        authorUrl: "",
        title: lead.signalType === "Job post" && lead.company ? `${lead.company}: ${lead.signalText.split("\n")[0].slice(0, 200)}` : "",
        text: lead.signalText,
        postedAt: posted,
        query: lead.source,
        sourceScore: null,
        raw: null,
        status: "new",
        verdict: "",
        leadId: lead.id,
        processedAt: null,
        createdAt: lead.createdAt,
      } satisfies Signal;
      const answer = await parseWithClaude({
        schema: answerSchema,
        system,
        prompt: buildPrompt(sig),
        effort: "low",
        model: env.curationModel,
        timeoutMs: Math.max(8_000, BUDGET_MS - (Date.now() - started)),
      });
      calls += 1;
      if (answer.usage) {
        inTok += answer.usage.inputTokens;
        outTok += answer.usage.outputTokens;
      }
      if (!answer.ok) {
        row.error = answer.error.slice(0, 200);
        continue;
      }
      const v = answer.value;
      row.aiDecision = v.decision === "reject" ? `reject${v.growAccount ? " (grow)" : ""}: ${v.reason.slice(0, 160)}` : "lead";
      const facts = toFacts(v);
      const hireAsk = business.scoring.askTypes.find((t) => t.kind === "hire")?.key;
      if (v.hiring && hireAsk && askKind(facts.askType) !== "hire") facts.askType = hireAsk;
      try {
        const r = await applyScore(lead, facts, { actor: "claude", reopenLost: reopenLost.includes(lead.id), dryRun: !apply });
        row.after = r.score.tier === "Reject" ? "Reject" : `${r.score.fit + r.score.signal} (${r.score.grade}${r.score.level})`;
        row.tier = r.score.tier;
        row.why = r.score.why.slice(0, 300);
        row.move = r.move || "no change";
      } catch (err) {
        row.error = (err instanceof Error ? err.message.split("\nparams:")[0] : String(err)).slice(0, 200);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, leads.length) }, worker));

  const costUsd = Math.round(estimateCostUsd(inTok, outTok, env.curationModel) * 10_000) / 10_000;
  if (calls) {
    await db.insert(schema.toolUsage).values({
      date: todayIST(),
      tool: "anthropic",
      used: costUsd,
      notes: `v2 re-score (${env.curationModel}): ${calls} leads${apply ? ", applied" : ", dry run"} (${inTok} in / ${outTok} out tokens)`,
      createdBy: "claude",
    });
  }
  rows.sort((a, b) => a.id - b.id);
  return NextResponse.json({ applied: apply, costUsd, rows, notDone: leads.length - rows.length });
}
