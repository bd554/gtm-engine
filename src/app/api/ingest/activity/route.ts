/**
 * POST /api/ingest/activity — manual outreach counts per day and channel (a daily
 * log), e.g. LinkedIn DMs a teammate sent by hand.
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { addDays, isYmd, todayIST } from "@/lib/dates";
import { SIDES } from "@/lib/vocab";

export const dynamic = "force-dynamic";

/** A real calendar date "YYYY-MM-DD" (isYmd alone lets 2026-13-45 through). */
const realYmd = (s: string) => isYmd(s) && addDays(s, 0) === s;

const count = z.number().int("Use a whole number.").min(0).max(10_000).nullish();

const Entry = z.object({
  date: z.string().trim().refine(realYmd, "date must be YYYY-MM-DD.").nullish(),
  side: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(SIDES)),
  /** A Channels name, e.g. "LinkedIn DMs", "WhatsApp community" */
  channel: z.string().trim().min(1, "channel is required.").max(80),
  reachedOut: count,
  replies: count,
  callsBooked: count,
  notes: z
    .string()
    .nullish()
    .transform((v) => (v ?? "").trim().slice(0, 1000)),
});

const Body = z.object({
  entries: z.array(Entry).min(1, "Send at least one entry.").max(50, "Send at most 50 entries per request."),
});

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Expected {entries: [{date?, side, channel, reachedOut, replies, callsBooked, notes?}] (1-50)}.",
        issues: parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }
  const today = todayIST();
  const db = await getDb();
  const rows = await db
    .insert(schema.activityLog)
    .values(
      parsed.data.entries.map((e) => ({
        date: e.date ?? today,
        side: e.side,
        channel: e.channel,
        reachedOut: e.reachedOut ?? 0,
        replies: e.replies ?? 0,
        callsBooked: e.callsBooked ?? 0,
        notes: e.notes,
        createdBy: "claude",
      })),
    )
    .returning({ id: schema.activityLog.id });
  return NextResponse.json({ ok: true, inserted: rows.length, ids: rows.map((r) => r.id) });
}
