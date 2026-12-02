/**
 * Lessons for the post check, learned from the team's hand corrections.
 * The daily lead run reads the corrections in the
 * context (`corrections`), turns any pattern into a short rule and saves the
 * whole list here; the hourly post check (src/lib/curate.ts) reads it.
 *
 * GET  /api/agent/lessons → { lessons: string[] }
 * POST /api/agent/lessons { lessons: string[] } → replaces the list (at most 15,
 *      each at most 300 characters, newest first, each starting with its date).
 * Auth: Bearer INGEST_API_KEY. People edit the same list in Settings.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { getSetting, setSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const lessons = await getSetting("curation.lessons");
  return NextResponse.json({ lessons: Array.isArray(lessons) ? lessons : [] });
}

const Body = z.object({
  lessons: z.array(z.string().trim().min(5).max(300)).max(15),
});

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Send { lessons: string[] }: at most 15, each 5 to 300 characters." }, { status: 400 });
  }
  const lessons = [...new Set(parsed.data.lessons.map((l) => l.replace(/\s+/g, " ")))];
  await setSetting("curation.lessons", lessons, "claude");
  return NextResponse.json({ ok: true, lessons });
}
