/**
 * The credit plan for an optional credit guard (for example a Claude Code hook
 * on the machine that runs Claude, checked before every paid lead-tool call). Auth: Bearer INGEST_API_KEY.
 *
 * GET  /api/agent/caps → today's plan per tool: target, hard stop ("stopAt"),
 *      what's left today, and SnitchFeed's line for the month. See
 *      src/lib/credit-plan.ts.
 * POST /api/agent/caps {tool, toolName, reason, estimate?, leftToday?} → logs a
 *      blocked call as an automated run ("Credit guard"), so it shows on the
 *      Tools page and the Tool calendar.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { creditPlan } from "@/lib/credit-plan";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  return NextResponse.json(await creditPlan());
}

const Blocked = z.object({
  tool: z.string().trim().min(1).max(40),
  toolName: z.string().trim().max(200).optional().default(""),
  reason: z.string().trim().max(600).optional().default(""),
  estimate: z.number().min(0).max(1_000_000).nullish(),
  leftToday: z.number().min(0).max(1_000_000).nullish(),
});

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Blocked.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Expected {tool, toolName?, reason?, estimate?, leftToday?}." }, { status: 400 });
  }
  const b = parsed.data;
  const db = await getDb();
  await db.insert(schema.jobRuns).values({
    job: "credit-guard",
    status: "skipped",
    stats: { by: `Blocked a ${b.tool} call${b.toolName ? ` (${b.toolName})` : ""}`, tool: b.tool, estimate: b.estimate ?? null, leftToday: b.leftToday ?? null },
    error: b.reason.slice(0, 600),
    finishedAt: new Date(),
  });
  return NextResponse.json({ logged: true });
}
