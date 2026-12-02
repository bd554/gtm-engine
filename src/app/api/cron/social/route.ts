/**
 * GET /api/cron/social — the weekly Instagram pull (X is not pulled).
 * Called on Sunday evening by GitHub Actions (.github/workflows/weekly-social.yml),
 * before the Sunday weekly review; it can also be run by hand from the Actions tab.
 * Auth: Bearer CRON_SECRET (or INGEST_API_KEY, for a run by hand or from a script).
 * Accounts without keys are skipped; nothing is posted anywhere.
 */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { checkRunKey } from "@/lib/api-auth";
import { runSocialPull } from "@/lib/social-pull";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const auth = checkRunKey(req);
  if ("denied" in auth) return auth.denied;
  const db = await getDb();
  const [job] = await db.insert(schema.jobRuns).values({ job: "social", status: "running" }).returning({ id: schema.jobRuns.id });
  const started = Date.now();
  try {
    const results = await runSocialPull();
    const failed = results.filter((r) => !r.ok);
    const status = !results.length ? "skipped" : failed.length === results.length ? "failed" : failed.length ? "partial" : "ok";
    const stats = { by: auth.by, accounts: results.length, posts: results.reduce((n, r) => n + (r.posts ?? 0), 0), ms: Date.now() - started, results };
    await db
      .update(schema.jobRuns)
      .set({ status, stats, error: failed.length ? failed.map((f) => `${f.platform} ${f.handle}: ${f.note}`).join(" | ").slice(0, 1000) : null, finishedAt: new Date() })
      .where(eq(schema.jobRuns.id, job.id));
    return NextResponse.json(
      { ok: status !== "failed", status, results, ...(results.length ? {} : { note: "No Instagram tokens yet (INSTAGRAM_TOKENS)." }) },
      { status: status === "failed" ? 502 : 200 },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await db.update(schema.jobRuns).set({ status: "failed", error: msg.slice(0, 1000), finishedAt: new Date() }).where(eq(schema.jobRuns.id, job.id));
    return NextResponse.json({ ok: false, error: "The weekly pull failed; see job_runs." }, { status: 500 });
  }
}
