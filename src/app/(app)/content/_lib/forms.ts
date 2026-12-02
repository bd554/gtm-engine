/**
 * Form parsing shared by the content server actions (not a route: the
 * underscore keeps this folder out of routing).
 */
import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { istDateTime, isYmd, weekStart } from "@/lib/dates";
import { fstr, optInt, optNum } from "@/lib/format";
import { ACCOUNT_METRIC_FIELDS, POST_METRIC_FIELDS, type AccountMetricKey, type PostMetricKey } from "@/components/content/fields";

/** Postgres integer max; anything bigger is a typo. */
const INT_MAX = 2_000_000_000;

export function parseId(v: FormDataEntryValue | null | undefined): number | null {
  const n = Number(fstr(v));
  return Number.isInteger(n) && n > 0 && n < INT_MAX ? n : null;
}

export function clampStr(v: FormDataEntryValue | null | undefined, max: number): string {
  return fstr(v).slice(0, max);
}

/** "1.2K" → 1200 and "3M" → 3000000, as the apps show them; anything else as optInt reads it. */
function readCount(v: FormDataEntryValue | null): number | null {
  const m = /^([\d.,]+)\s*([km])$/i.exec(fstr(v));
  if (!m) return optInt(v);
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n * (m[2].toLowerCase() === "k" ? 1000 : 1_000_000)) : null;
}

function cleanInt(v: FormDataEntryValue | null): number | null {
  const n = readCount(v);
  return n === null || n < 0 || n > INT_MAX ? null : n;
}

/**
 * The label of the first field that has something typed in that isn't a
 * number (so "abc" doesn't silently clear the old value), or "".
 */
export function notANumber(fd: FormData, fields: readonly { key: string; label: string }[]): string {
  for (const f of fields) {
    if (fd.has(f.key) && fstr(fd.get(f.key)) && cleanInt(fd.get(f.key)) === null) return f.label;
  }
  return "";
}

function cleanNum(v: FormDataEntryValue | null): number | null {
  const n = optNum(v);
  return n === null || n < 0 || n > 86_400 ? null : Math.round(n * 10) / 10;
}

/** "HH:MM" or "" */
export function hhmm(v: FormDataEntryValue | null | undefined): string {
  const s = fstr(v);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : "";
}

/** An IST date + optional time from two form fields, or null when the date is blank/invalid. */
export function istMoment(fd: FormData, dateField: string, timeField: string, defaultTime: string): Date | null {
  const d = fstr(fd.get(dateField));
  if (!isYmd(d)) return null;
  return istDateTime(d, hhmm(fd.get(timeField)) || defaultTime);
}

export type PostMetricValues = Record<PostMetricKey, number | null>;

/** All post metric fields from a form (blank → null). */
export function parsePostMetrics(fd: FormData): PostMetricValues {
  const out = {} as PostMetricValues;
  for (const f of POST_METRIC_FIELDS) out[f.key] = f.decimals ? cleanNum(fd.get(f.key)) : cleanInt(fd.get(f.key));
  return out;
}

export type AccountMetricValues = Record<AccountMetricKey, number | null>;

export function parseAccountMetrics(fd: FormData): AccountMetricValues {
  const out = {} as AccountMetricValues;
  for (const f of ACCOUNT_METRIC_FIELDS) out[f.key] = cleanInt(fd.get(f.key));
  return out;
}

export function hasAnyNumber(values: Record<string, number | null>): boolean {
  return Object.values(values).some((v) => v !== null);
}

/** "taken at": the form's date + time (IST), else now. Never in the future. */
export function takenAt(fd: FormData): Date {
  const m = istMoment(fd, "takenDate", "takenTime", "12:00");
  const now = new Date();
  return m && m.getTime() <= now.getTime() + 60_000 ? m : now;
}

/**
 * Save one week of account numbers. If that account already has a row for the
 * week, the numbers given here overwrite it and blank fields keep what was
 * there, so two screenshots can fill one week.
 */
export async function upsertAccountSnapshot(opts: {
  accountId: number;
  week: string;
  values: AccountMetricValues;
  source: "manual" | "screenshot";
  screenshotId?: number | null;
  notes: string;
  by: string;
}): Promise<void> {
  const db = await getDb();
  const week = weekStart(opts.week);
  const existing = await db.query.accountSnapshots.findFirst({
    where: and(eq(schema.accountSnapshots.accountId, opts.accountId), eq(schema.accountSnapshots.weekStarting, week)),
    orderBy: [desc(schema.accountSnapshots.id)],
  });
  if (existing) {
    const patch: Partial<typeof schema.accountSnapshots.$inferInsert> = {};
    for (const f of ACCOUNT_METRIC_FIELDS) {
      const v = opts.values[f.key];
      if (v !== null) patch[f.key] = v;
    }
    if (opts.notes) patch.notes = opts.notes;
    if (opts.screenshotId) {
      patch.screenshotId = opts.screenshotId;
      patch.source = opts.source;
    }
    if (Object.keys(patch).length) await db.update(schema.accountSnapshots).set(patch).where(eq(schema.accountSnapshots.id, existing.id));
    return;
  }
  await db.insert(schema.accountSnapshots).values({
    accountId: opts.accountId,
    weekStarting: week,
    ...opts.values,
    source: opts.source,
    screenshotId: opts.screenshotId ?? null,
    notes: opts.notes,
    createdBy: opts.by,
  });
}

/** Remove a screenshot once no post snapshot or weekly row points at it (screenshots can show private things). */
export async function deleteScreenshotIfUnused(id: number | null | undefined): Promise<void> {
  if (!id) return;
  const db = await getDb();
  const [[a], [b]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(schema.postMetrics).where(eq(schema.postMetrics.screenshotId, id)),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.accountSnapshots).where(eq(schema.accountSnapshots.screenshotId, id)),
  ]);
  if (a.n + b.n === 0) await db.delete(schema.screenshots).where(eq(schema.screenshots.id, id));
}
