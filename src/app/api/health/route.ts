/**
 * GET /api/health — public liveness check for uptime monitors and the
 * scheduler. Says only whether the app and its database answer: no secrets,
 * no counts.
 */
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";

export const dynamic = "force-dynamic";

async function dbAnswers(): Promise<boolean> {
  try {
    const db = await getDb();
    const check = db
      .execute(sql`select 1`)
      .then(() => true)
      .catch(() => false);
    const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5_000));
    return await Promise.race([check, timeout]);
  } catch {
    return false;
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, db: await dbAnswers(), time: new Date().toISOString() }, { headers: { "cache-control": "no-store" } });
}
