/**
 * POST /api/ingest/brief — the morning run posts the day's brief (BriefPayload).
 * One brief per date (team time zone). Videos and founders are also added to the library
 * and the network (no duplicates).
 *
 * Two parts: the morning founder brief posts `part: "founder"` and
 * the daily lead run posts `part: "leads"`. Each part is stored on its own and
 * the brief shown is the two combined (lib/brief-types combineParts), so
 * re-posting a part replaces only that part. With no `part`, the post replaces
 * the whole brief, as before.
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { BriefPayload, combineParts, readParts } from "@/lib/brief-types";
import { addDays, isYmd, todayIST } from "@/lib/dates";
import { env } from "@/lib/env";
import { truncate } from "@/lib/format";
import { postToSlack } from "@/lib/notify";
import { getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** A real calendar date "YYYY-MM-DD" (isYmd alone lets 2026-13-45 through). */
const realYmd = (s: string) => isYmd(s) && addDays(s, 0) === s;

function issues(err: z.ZodError) {
  return err.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message }));
}

/** LinkedIn URL without query string or trailing slash, else "name|company". */
function founderKey(f: { name: string; company: string; linkedinUrl: string }): string {
  const url = f.linkedinUrl.trim().toLowerCase().replace(/[?#].*$/, "").replace(/\/+$/, "");
  if (url) return url;
  return `${f.name.trim().toLowerCase()}|${f.company.trim().toLowerCase()}`;
}

/** GET /api/ingest/brief?date=YYYY-MM-DD (default today): read a stored brief back. */
export async function GET(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const date = new URL(req.url).searchParams.get("date") ?? todayIST();
  if (!realYmd(date)) return NextResponse.json({ error: "date must be YYYY-MM-DD." }, { status: 400 });
  const db = await getDb();
  const row = await db.query.briefs.findFirst({ where: eq(schema.briefs.date, date) });
  if (!row) return NextResponse.json({ error: `No brief for ${date}.` }, { status: 404 });
  return NextResponse.json({
    date: row.date,
    summary: row.summary,
    content: row.content,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = BriefPayload.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Expected {date?: 'YYYY-MM-DD', summary?: string, part?: 'founder' | 'leads', content: BriefContent}. See docs/API.md.", issues: issues(parsed.error) },
      { status: 400 },
    );
  }
  const { content, part } = parsed.data;
  const date = parsed.data.date ?? todayIST();
  if (!realYmd(date)) return NextResponse.json({ error: "date must be a real YYYY-MM-DD date." }, { status: 400 });
  const partSummary = (parsed.data.summary || content.headline || "").slice(0, 1000);

  const db = await getDb();
  const existed = await db.query.briefs.findFirst({ where: eq(schema.briefs.date, date), columns: { id: true, content: true } });
  const oldParts = readParts(existed?.content);
  const partIsNew = Boolean(part && !oldParts[part]);

  // The row's content: the parts combined (plus the parts themselves), or the whole brief.
  let stored: Record<string, unknown> = content;
  let summary = partSummary;
  if (part) {
    const parts = { ...oldParts, [part]: { content, summary: partSummary } };
    const combined = combineParts(parts);
    stored = { ...combined.content, _parts: parts };
    summary = combined.summary || partSummary;
  }
  await db
    .insert(schema.briefs)
    .values({ date, content: stored, summary, createdBy: "claude" })
    .onConflictDoUpdate({ target: schema.briefs.date, set: { content: stored, summary, updatedAt: new Date() } });

  // Videos: one row per URL, keeping the earliest brief date.
  const videos = content.videos.filter((v) => v.url.trim());
  let videosAdded = 0;
  if (videos.length) {
    const ins = await db
      .insert(schema.videos)
      .values(
        videos.map((v) => ({
          url: v.url.trim(),
          title: v.title,
          channelName: v.channel,
          durationMin: v.durationMin ?? null,
          why: v.why,
          topic: v.topic,
          briefDate: date,
        })),
      )
      .onConflictDoNothing({ target: schema.videos.url })
      .returning({ id: schema.videos.id });
    videosAdded = ins.length;
    await db
      .update(schema.videos)
      .set({ briefDate: date })
      .where(
        and(
          inArray(
            schema.videos.url,
            videos.map((v) => v.url.trim()),
          ),
          or(isNull(schema.videos.briefDate), gt(schema.videos.briefDate, date)),
        ),
      );
  }

  // Founders: one row per LinkedIn URL (or name + company).
  let foundersAdded = 0;
  if (content.founders.length) {
    const byKey = new Map(content.founders.map((f) => [founderKey(f), f]));
    const ins = await db
      .insert(schema.founders)
      .values(
        [...byKey].map(([dedupeKey, f]) => ({
          name: f.name,
          company: f.company,
          role: f.role,
          linkedinUrl: f.linkedinUrl.trim(),
          location: f.location,
          why: f.why,
          note: f.note,
          briefDate: date,
          dedupeKey,
          addedBy: "claude",
        })),
      )
      .onConflictDoNothing({ target: schema.founders.dedupeKey })
      .returning({ id: schema.founders.id });
    foundersAdded = ins.length;
  }

  await db.insert(schema.jobRuns).values({
    job: "brief",
    status: "ok",
    stats: { date, part: part ?? "whole", replaced: Boolean(existed), videosAdded, foundersAdded },
    finishedAt: new Date(),
  });

  // One Slack line for a new brief for today, and one when the lead run's part
  // first lands on it (not for re-posts or back-fills).
  let notified = false;
  const firstLeadsPart = part === "leads" && partIsNew && Boolean(existed);
  if ((!existed || firstLeadsPart) && date === todayIST() && (await getSetting("notify.newLead"))) {
    const headline = truncate(content.headline || partSummary || "no headline", 200);
    const text = firstLeadsPart
      ? `Today's leads are in the brief: ${headline} · ${env.appUrl}`
      : `Today's brief is ready: ${headline} · ${env.appUrl}`;
    notified = await postToSlack(text);
  }

  return NextResponse.json({ ok: true, date, part: part ?? "whole", replaced: Boolean(existed), videosAdded, foundersAdded, notified });
}
