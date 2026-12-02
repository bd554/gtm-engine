/**
 * GET (or POST) /api/cron/listeners — the hourly listener run. Three timers call it:
 * - GitHub Actions every hour (.github/workflows/hourly-listeners.yml), with CRON_SECRET;
 * - Vercel Cron once a day (vercel.json), with CRON_SECRET;
 * - optionally, a backup scheduler of your own, with INGEST_API_KEY and
 *   `?ifIdleMinutes=40`, so it only runs when no run started in the last 40 minutes.
 *
 * 0. Mark emails sent from connected Gmails (src/lib/gmail-sync.ts).
 * 1. Pull new SnitchFeed mentions into `signals` (when SNITCHFEED_API_KEY is set).
 * 2. Curate new signals with the Claude API (up to listeners.maxPerRun).
 * 3. Record the run in job_runs.
 *
 * Vercel Hobby stops a function at 60 s, so fetching and curation are capped
 * and curation gets whatever time is left.
 */
import { NextResponse } from "next/server";
import { and, desc, eq, gte, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { checkRunKey } from "@/lib/api-auth";
import { runCuration, type CurationResult } from "@/lib/curate";
import { nudgeClaimedNotMarked } from "@/lib/nudges";
import { draftMissingMessages } from "@/lib/reply-draft";
import { env } from "@/lib/env";
import { getSettings } from "@/lib/settings";
import { fetchNewMentions } from "@/lib/sources/snitchfeed";
import { syncGmailSends } from "@/lib/gmail-sync";
import { maybeRemindWeeklyReview } from "@/lib/weekly-review";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Total time this run allows itself (leaves headroom under the 60 s limit). */
const RUN_BUDGET_MS = 50_000;
/** Mentions fetched per run at most (newest first; repeats are skipped by the database). */
const MAX_MENTIONS = 200;
/** A "running" row younger than this means another run is still going. */
const OVERLAP_MS = 2 * 60_000;

function errText(err: unknown): string {
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
  return (cause || (err instanceof Error ? err.message.split("\nparams:")[0] : String(err))).slice(0, 300);
}

async function run(req: Request) {
  const auth = checkRunKey(req);
  if ("denied" in auth) return auth.denied;
  const by = auth.by;
  const started = Date.now();

  const db = await getDb();
  // Sunday 11 pm (team time zone): one Slack nudge for the weekly content review (never blocks the run).
  await maybeRemindWeeklyReview();
  // Emails sent from connected Gmails get marked sent. Never blocks the run.
  const gmail = await syncGmailSends({ max: 40, budgetMs: 8_000 }).catch((err) => ({ checked: 0, marked: 0, errors: [errText(err)] }));
  const s = await getSettings(["listeners.enabled", "listeners.maxPerRun", "listeners.maxAgeHours"]);
  if (!s["listeners.enabled"]) {
    return NextResponse.json({ ok: true, skipped: "The hourly listeners are turned off in Settings." });
  }

  // Backup timers pass ?ifIdleMinutes=N: skip when a run (that didn't fail) started in the last N minutes.
  const idleMinutes = Math.min(720, Number(new URL(req.url).searchParams.get("ifIdleMinutes")) || 0);
  if (idleMinutes > 0) {
    const recent = await db.query.jobRuns.findFirst({
      where: and(
        eq(schema.jobRuns.job, "listeners"),
        ne(schema.jobRuns.status, "failed"),
        gte(schema.jobRuns.startedAt, new Date(Date.now() - idleMinutes * 60_000)),
      ),
      orderBy: desc(schema.jobRuns.startedAt),
      columns: { id: true, startedAt: true },
    });
    if (recent) {
      const ago = Math.max(0, Math.round((Date.now() - recent.startedAt.getTime()) / 60_000));
      return NextResponse.json({ ok: true, skipped: `Run #${recent.id} started ${ago} minutes ago, so this backup run isn't needed.` });
    }
  }

  const busy = await db.query.jobRuns.findFirst({
    where: and(eq(schema.jobRuns.job, "listeners"), eq(schema.jobRuns.status, "running"), gte(schema.jobRuns.startedAt, new Date(Date.now() - OVERLAP_MS))),
    columns: { id: true },
  });
  if (busy) return NextResponse.json({ ok: true, skipped: `Another listener run (#${busy.id}) is still going.` });

  const [job] = await db.insert(schema.jobRuns).values({ job: "listeners", status: "running" }).returning({ id: schema.jobRuns.id });
  const stats = { fetched: 0, inserted: 0, curated: 0, leads: 0, rejected: 0, duplicates: 0, errors: 0 };
  const problems: string[] = [];
  const notes: string[] = [];
  let curation: CurationResult | undefined;

  try {
    // 1. SnitchFeed
    if (env.snitchfeedApiKey) {
      const since = new Date(Date.now() - Math.max(1, s["listeners.maxAgeHours"]) * 3_600_000);
      const got = await fetchNewMentions({ since, limit: MAX_MENTIONS });
      if (!got.ok) {
        problems.push(`SnitchFeed: ${got.error}`);
        stats.errors += 1;
      } else {
        stats.fetched = got.mentions.length;
        if (got.warning) notes.push(`SnitchFeed: ${got.warning}`);
        if (got.mentions.length) {
          const ins = await db
            .insert(schema.signals)
            .values(got.mentions.map((m) => ({ ...m, status: "new" })))
            .onConflictDoNothing({ target: [schema.signals.source, schema.signals.externalId] })
            .returning({ id: schema.signals.id });
          stats.inserted = ins.length;
        }
      }
    } else {
      notes.push("SnitchFeed isn't connected (SNITCHFEED_API_KEY not set); only curating stored signals.");
    }

    // 2. Curation with the time that's left.
    const left = RUN_BUDGET_MS - (Date.now() - started);
    if (left > 8_000) {
      curation = await runCuration({ limit: s["listeners.maxPerRun"], actor: "listener", budgetMs: left });
      stats.curated = curation.processed;
      stats.leads = curation.leads;
      stats.rejected = curation.rejected;
      stats.duplicates = curation.duplicates;
      stats.errors += curation.errors;
    } else {
      notes.push("No time left for curation in this run.");
    }

    // 2b. Every lead gets a message: draft the missing DMs and replies with the time left.
    const leftForDrafts = RUN_BUDGET_MS - (Date.now() - started);
    if (leftForDrafts > 15_000) {
      try {
        const m = await draftMissingMessages({ limit: 8, budgetMs: leftForDrafts - 2_000, actor: "listener" });
        if (m.drafted || m.failed) notes.push(`Drafted ${m.drafted} missing message${m.drafted === 1 ? "" : "s"}${m.failed ? `, ${m.failed} failed` : ""}${m.leftOver ? `, ${m.leftOver} left for the next run` : ""}.`);
        else if (m.note) notes.push(`Missing messages: ${m.note}`);
      } catch (err) {
        notes.push(`Drafting missing messages failed: ${errText(err)}`);
      }
    }

    // 3. "Picked up, not marked" DMs: one Slack nudge per lead.
    try {
      const nudged = await nudgeClaimedNotMarked();
      if (nudged) notes.push(`Slack nudge for ${nudged} DM${nudged === 1 ? "" : "s"} picked up but not marked Done.`);
    } catch (err) {
      notes.push(`DM nudge failed: ${errText(err)}`);
    }

    const skippedReason = curation?.skippedReason;
    const nothingRan = !env.snitchfeedApiKey && Boolean(skippedReason);
    const status = nothingRan ? "skipped" : problems.length || stats.errors ? (stats.inserted || stats.curated ? "partial" : "failed") : skippedReason ? "partial" : "ok";
    const finished = { by, ...stats, ms: Date.now() - started, ...(skippedReason ? { skippedReason } : {}), ...(notes.length ? { notes } : {}) };

    await db
      .update(schema.jobRuns)
      .set({ status, stats: finished, error: problems.length ? problems.join(" | ").slice(0, 1000) : null, finishedAt: new Date() })
      .where(eq(schema.jobRuns.id, job.id));

    // A failed run answers 502 so the scheduler marks it red (GitHub emails on failed runs).
    return NextResponse.json(
      {
        ok: status !== "failed",
        runId: job.id,
        status,
        stats: finished,
        ...(skippedReason ? { skippedReason } : {}),
        ...(problems.length ? { problems } : {}),
        ...(gmail.checked || gmail.errors.length ? { gmail } : {}),
      },
      { status: status === "failed" ? 502 : 200 },
    );
  } catch (err) {
    const msg = errText(err);
    console.error("[cron/listeners] run failed:", msg);
    await db
      .update(schema.jobRuns)
      .set({ status: "failed", stats: { by, ...stats, ms: Date.now() - started }, error: msg, finishedAt: new Date() })
      .where(eq(schema.jobRuns.id, job.id));
    return NextResponse.json({ ok: false, runId: job.id, status: "failed", error: "The listener run failed; see job_runs for details.", stats }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
