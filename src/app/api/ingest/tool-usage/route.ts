/**
 * POST /api/ingest/tool-usage — credits spent per tool. One row per entry; post each spend once (a retry counts twice).
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { addDays, isYmd, todayIST } from "@/lib/dates";

export const dynamic = "force-dynamic";

/** A real calendar date "YYYY-MM-DD" (isYmd alone lets 2026-13-45 through). */
const realYmd = (s: string) => isYmd(s) && addDays(s, 0) === s;

const Entry = z.object({
  date: z.string().trim().refine(realYmd, "date must be YYYY-MM-DD.").nullish(),
  /** "crustdata", "apollo", "hunter", "hunter_verify", "prospeo", "lusha", "theirstack", "snitchfeed", "anthropic"... */
  tool: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_.-]{0,39}$/, "tool must be a short lower-case key like \"crustdata\" or \"hunter_verify\"."),
  used: z.number().min(0, "used can't be negative.").max(1_000_000),
  balanceAfter: z.number().min(-1_000_000).max(100_000_000).nullish(),
  notes: z
    .string()
    .nullish()
    .transform((v) => (v ?? "").trim().slice(0, 500)),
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
        error: "Expected {entries: [{date?, tool, used, balanceAfter?, notes?}] (1-50)}.",
        issues: parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }
  const today = todayIST();
  const db = await getDb();
  const rows = await db
    .insert(schema.toolUsage)
    .values(
      parsed.data.entries.map((e) => ({
        date: e.date ?? today,
        tool: e.tool,
        used: e.used,
        balanceAfter: e.balanceAfter ?? null,
        notes: e.notes,
        createdBy: "claude",
      })),
    )
    .returning({ id: schema.toolUsage.id });
  return NextResponse.json({ ok: true, inserted: rows.length, ids: rows.map((r) => r.id) });
}
