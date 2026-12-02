/**
 * POST /api/ingest/signals — raw listener hits (F5Bot alerts read from Gmail,
 * AyeWatch, Google Alerts, SnitchFeed...) before curation. Stored once per
 * (source, externalId); repeats are skipped. With `curate: true` the Claude API
 * curates new signals right away. Auth: Bearer INGEST_API_KEY.
 *
 * An item with `decided: "rejected"` and a `verdict` is stored as already
 * rejected and never curated: the daily lead run posts every candidate
 * it dropped (score 0-2 or failed the check) this way, with sources crustdata,
 * theirstack, news or research, so the team sees them in Leads → Rejected.
 */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { runCuration } from "@/lib/curate";
import { getSetting } from "@/lib/settings";
import { SIGNAL_PLATFORMS, SIGNAL_SOURCES } from "@/lib/vocab";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const text = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => (v ?? "").trim().slice(0, max));

const PLATFORM_ALIASES: Record<string, string> = { twitter: "x", hackernews: "hn", "hacker news": "hn" };

const SignalItem = z.object({
  source: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(SIGNAL_SOURCES)),
  platform: z
    .preprocess((v) => {
      if (typeof v !== "string") return v;
      const p = v.trim().toLowerCase();
      return PLATFORM_ALIASES[p] ?? p;
    }, z.enum(SIGNAL_PLATFORMS))
    .optional()
    .default("other"),
  externalId: z.union([z.string(), z.number()]).transform((v) => String(v).trim().slice(0, 300)).refine((v) => v.length > 0, "is required"),
  url: text(2000),
  author: text(200),
  authorUrl: text(2000),
  title: text(500),
  text: text(10_000),
  postedAt: z
    .string()
    .nullish()
    .transform((v, ctx) => {
      if (!v) return null;
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) {
        ctx.addIssue({ code: "custom", message: "postedAt must be an ISO date-time, e.g. 2026-11-26T09:15:00+05:30." });
        return z.NEVER;
      }
      return d;
    }),
  query: text(500),
  /** 0-1. A 0-100 score is accepted and scaled. */
  sourceScore: z
    .number()
    .min(0)
    .max(100)
    .nullish()
    .transform((v) => (v === null || v === undefined ? null : v > 1 ? v / 100 : v)),
  raw: z.unknown().optional(),
  /** "rejected": already judged by the caller; stored as rejected with `verdict`, never curated. */
  decided: z.enum(["rejected"]).optional(),
  verdict: text(1000),
});

const Body = z.object({
  signals: z.array(z.unknown()).min(1, "Send at least one signal.").max(200, "Send at most 200 signals per request."),
  curate: z.boolean().optional(),
});

function issues(err: z.ZodError) {
  return err.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message }));
}

/** Keep `raw` small: drop it if it's over ~20 KB. */
function smallRaw(raw: unknown): unknown {
  if (raw === undefined || raw === null) return null;
  try {
    return JSON.stringify(raw).length <= 20_000 ? raw : { note: "raw payload dropped: over 20 KB" };
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Expected {signals: [...] (1-200), curate?: boolean}.", issues: issues(parsed.error) },
      { status: 400 },
    );
  }

  const invalid: { index: number; reason: string }[] = [];
  const rows: (typeof schema.signals.$inferInsert)[] = [];
  const seen = new Set<string>();
  let repeatedInBody = 0;
  for (const [index, raw] of parsed.data.signals.entries()) {
    const item = SignalItem.safeParse(raw);
    if (!item.success) {
      invalid.push({ index, reason: issues(item.error).map((i) => `${i.path || "signal"}: ${i.message}`).join("; ").slice(0, 500) });
      continue;
    }
    const key = `${item.data.source}\u0000${item.data.externalId}`;
    if (seen.has(key)) {
      repeatedInBody += 1;
      continue;
    }
    seen.add(key);
    const { decided, verdict, ...rest } = item.data;
    if (decided === "rejected" && !verdict) {
      invalid.push({ index, reason: "verdict: a rejected item needs the reason it was dropped" });
      continue;
    }
    rows.push(
      decided === "rejected"
        ? { ...rest, raw: smallRaw(rest.raw), status: "rejected", verdict, processedAt: new Date() }
        : { ...rest, raw: smallRaw(rest.raw), status: "new" },
    );
  }

  const db = await getDb();
  let inserted = 0;
  if (rows.length) {
    const ins = await db
      .insert(schema.signals)
      .values(rows)
      .onConflictDoNothing({ target: [schema.signals.source, schema.signals.externalId] })
      .returning({ id: schema.signals.id });
    inserted = ins.length;
  }
  const skipped = rows.length - inserted + repeatedInBody;

  // One run record per batch, counted by source, so the Tool calendar can show
  // how many times each alert tool (F5Bot, Google Alerts...) sent posts in.
  if (rows.length) {
    const sources: Record<string, number> = {};
    for (const r of rows) sources[r.source] = (sources[r.source] ?? 0) + 1;
    await db.insert(schema.jobRuns).values({
      job: "ingest",
      status: "ok",
      stats: { by: "signals", trigger: "ingest/signals", sources, posted: rows.length, inserted, skipped },
      finishedAt: new Date(),
    });
  }

  let curation: Awaited<ReturnType<typeof runCuration>> | undefined;
  if (parsed.data.curate) {
    const [run] = await db.insert(schema.jobRuns).values({ job: "curate", status: "running" }).returning({ id: schema.jobRuns.id });
    try {
      curation = await runCuration({ limit: await getSetting("listeners.maxPerRun"), actor: "claude", budgetMs: 45_000 });
      await db
        .update(schema.jobRuns)
        .set({
          status: curation.skippedReason ? "skipped" : curation.errors ? "partial" : "ok",
          stats: { trigger: "ingest/signals", ...curation },
          finishedAt: new Date(),
        })
        .where(eq(schema.jobRuns.id, run.id));
    } catch (err) {
      const msg = err instanceof Error ? err.message.split("\nparams:")[0].slice(0, 300) : "unknown error";
      console.error("[ingest/signals] curation failed:", msg);
      await db.update(schema.jobRuns).set({ status: "failed", error: msg, finishedAt: new Date() }).where(eq(schema.jobRuns.id, run.id));
      return NextResponse.json({ inserted, skipped, invalid: invalid.length, invalidItems: invalid, curation: { error: "Curation failed; the signals are saved and the next hourly run will retry." } });
    }
  }

  return NextResponse.json({ inserted, skipped, invalid: invalid.length, invalidItems: invalid, ...(curation ? { curation } : {}) });
}
