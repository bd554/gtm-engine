/**
 * GET /api/live — a tiny "has anything changed?" check for Reach out.
 *
 * Reach out used to reload itself every 30 seconds whether or not anything
 * had changed, and every reload rebuilt the page plus every sidebar page it
 * prefetches (about 20 server renders each time), which was slow.
 * Now the page asks this route instead (one small query) and reloads only
 * when the answer changes. Signed-in teammates only; no data, just a stamp.
 *
 * It also nudges the Gmail sync (at most every two minutes per server), so a
 * draft sent in Gmail is marked Sent while the page sits open.
 */
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { syncGmailSoon } from "@/lib/gmail-sync";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const db = await getDb();
  const rows = await db.execute(sql`
    select concat_ws('|',
      (select count(*) from outbox), (select max(updated_at) from outbox),
      (select count(*) from leads), (select max(updated_at) from leads),
      (select max(id) from lead_events),
      (select count(*) from contacted), (select max(updated_at) from contacted)
    ) as v`);
  const first = (Array.isArray(rows) ? rows[0] : (rows as { rows?: unknown[] }).rows?.[0]) as { v?: string } | undefined;
  syncGmailSoon();
  return NextResponse.json({ v: first?.v ?? "" }, { headers: { "cache-control": "no-store" } });
}
