/**
 * Date helpers. The team works in one time zone (business.market.timezone in
 * src/config/business.ts), so "today", weeks and day boundaries are always
 * computed there. The names say IST because the example business is in
 * India; they mean "the team's local time" wherever you set it.
 *
 * The fixed UTC offset (business.market.utcOffset) is used to turn a local
 * date and time into an instant, so daylight saving is not applied.
 */
import { business } from "@/config/business";

export const TZ = business.market.timezone;
/** "+05:30": the team's UTC offset. */
export const TZ_OFFSET = business.market.utcOffset;
/** Locale for dates and numbers. */
export const LOCALE = business.market.locale;

const ymdFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "YYYY-MM-DD" for a moment, in IST. */
export function toYmd(d: Date = new Date()): string {
  return ymdFmt.format(d);
}

/** Today's IST date as "YYYY-MM-DD". */
export function todayIST(): string {
  return toYmd(new Date());
}

/** Parse "YYYY-MM-DD" as a UTC-midnight Date (for date arithmetic only). */
export function parseYmd(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function addDays(ymd: string, days: number): string {
  const d = parseYmd(ymd);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((parseYmd(b).getTime() - parseYmd(a).getTime()) / 86_400_000);
}

/** Monday of the IST week containing ymd. */
export function weekStart(ymd: string = todayIST()): string {
  const d = parseYmd(ymd);
  const dow = d.getUTCDay(); // 0 Sun .. 6 Sat
  const diff = dow === 0 ? -6 : 1 - dow;
  return addDays(ymd, diff);
}

/** The UTC instant at which an IST date starts (00:00 IST). */
export function istDayStart(ymd: string): Date {
  return new Date(`${ymd}T00:00:00${TZ_OFFSET}`);
}

/** Combine an IST date and "HH:MM" into an instant. */
export function istDateTime(ymd: string, hhmm: string): Date {
  return new Date(`${ymd}T${hhmm || "00:00"}:00${TZ_OFFSET}`);
}

const dayFmt = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, day: "numeric", month: "short" });
const dayYearFmt = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
const longFmt = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
const timeFmt = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true });
const hhmmFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });

/** "26 Nov" (adds the year when it isn't this year). Accepts a Date or "YYYY-MM-DD". */
export function fmtDate(d: Date | string | null | undefined): string {
  if (!d) return "";
  const date = typeof d === "string" ? new Date(`${d.slice(0, 10)}T12:00:00${TZ_OFFSET}`) : d;
  const sameYear = toYmd(date).slice(0, 4) === todayIST().slice(0, 4);
  return (sameYear ? dayFmt : dayYearFmt).format(date);
}

/** "Thursday, 26 November" */
export function fmtLongDate(d: Date | string): string {
  const date = typeof d === "string" ? new Date(`${d.slice(0, 10)}T12:00:00${TZ_OFFSET}`) : d;
  return longFmt.format(date);
}

/** "6:40 pm" in IST */
export function fmtTime(d: Date | null | undefined): string {
  return d ? timeFmt.format(d).replace(" ", " ") : "";
}

/** "18:40" in IST, for <input type="time"> */
export function toHhmm(d: Date | null | undefined): string {
  return d ? hhmmFmt.format(d) : "";
}

/** "26 Nov, 6:40 pm" */
export function fmtDateTime(d: Date | null | undefined): string {
  return d ? `${fmtDate(d)}, ${fmtTime(d)}` : "";
}

/** "5 min ago", "3 h ago", "2 d ago", else the date. */
export function fmtAgo(d: Date | null | undefined, now: Date = new Date()): string {
  if (!d) return "";
  const s = Math.round((now.getTime() - d.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return fmtDate(d);
}

/** Validate "YYYY-MM-DD". */
export function isYmd(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseYmd(s).getTime()) && addDays(s, 0) === s;
}
