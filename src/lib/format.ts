/** Number and text formatting helpers (shared by server and client components). */
import { business, formatMoney } from "@/config/business";

const inFmt = new Intl.NumberFormat(business.market.locale);

/** 12,34,567 in the market's own grouping (business.market.locale). Empty for null. */
export function fmtNum(n: number | null | undefined): string {
  return n === null || n === undefined || Number.isNaN(n) ? "" : inFmt.format(n);
}

/** An amount in the market's currency (Intl formatting). Empty for null. */
export function fmtMoney(n: number | null | undefined): string {
  return n === null || n === undefined ? "" : formatMoney(n);
}

/** 12.5% (one decimal), or "–" when the denominator is 0. */
export function fmtPct(num: number, den: number): string {
  if (!den) return "–";
  const p = (num / den) * 100;
  return `${p >= 10 || p === 0 ? Math.round(p) : p.toFixed(1)}%`;
}

/** Compact: 1.2K, 3.4L style is confusing for social numbers, so use K/M. */
export function fmtCompact(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (Math.abs(n) >= 10_000) return `${Math.round(n / 1000)}K`;
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

/** Lower-case, trimmed email ("" if it doesn't look like one). */
export function normEmail(s: string | null | undefined): string {
  const e = (s ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : "";
}

/** Bare domain from a URL or email: "https://www.Example.com/about" → "example.com". */
export function bareDomain(s: string | null | undefined): string {
  let v = (s ?? "").trim().toLowerCase();
  if (!v) return "";
  if (v.includes("@") && !v.includes("/")) v = v.split("@")[1] ?? "";
  v = v.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "");
  v = v.split(/[/?#]/)[0] ?? "";
  return v.includes(".") ? v : "";
}

/** Free email providers: their domain says nothing about the company. */
export const FREE_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.in",
  "yahoo.co.in",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "rediffmail.com",
  "zoho.com",
  "aol.com",
]);

/** Lower-case company name without punctuation or legal suffixes. */
export function normCompany(s: string | null | undefined): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(private|pvt|limited|ltd|llp|inc|technologies|technology|solutions)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Make a pasted URL clickable ("example.com" → "https://example.com"). */
export function toHref(s: string | null | undefined): string {
  const v = (s ?? "").trim();
  if (!v) return "";
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[\w.-]+\.[a-z]{2,}/i.test(v)) return `https://${v}`;
  return "";
}

/** "Hello world, this is long" → "Hello world, this…" */
export function truncate(s: string | null | undefined, n: number): string {
  const v = (s ?? "").trim();
  return v.length > n ? `${v.slice(0, n - 1).trimEnd()}…` : v;
}

export function clampInt(v: unknown, min: number, max: number, fallback = min): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/** Parse an optional integer from a form value ("" → null; "1,234" → 1234). */
export function optInt(v: FormDataEntryValue | null | undefined): number | null {
  const s = String(v ?? "").replace(/[,\s\p{Sc}]/gu, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** Parse an optional number (keeps decimals). */
export function optNum(v: FormDataEntryValue | null | undefined): number | null {
  const s = String(v ?? "").replace(/[,\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Form value as trimmed string. */
export function fstr(v: FormDataEntryValue | null | undefined): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Query parameters that only track where a click came from; they never identify a post or job. */
const TRACKING_PARAM = /^(utm_.*|ref|ref_.*|refid|fbclid|gclid|igshid|si|trk|trk_.*|trackingid|mc_.*|share_id|from|source|src|feature)$/i;

/**
 * A link reduced to what identifies the page, for spotting duplicate leads.
 * Keeps query parameters that identify content (Indeed's ?jk=, Naukri's ?id=),
 * drops tracking parameters and the #fragment. Lower-case, no trailing slash.
 * A link without identifying parameters gives the same result as before
 * (the old rule dropped every parameter).
 */
export function normLink(raw: string | null | undefined): string {
  const s = (raw ?? "").trim().replace(/#.*$/, "");
  if (!s) return "";
  const qi = s.indexOf("?");
  const base = (qi >= 0 ? s.slice(0, qi) : s).toLowerCase().replace(/\/+$/, "");
  if (qi < 0) return base;
  const keep = [...new URLSearchParams(s.slice(qi + 1)).entries()]
    .filter(([k, v]) => v !== "" && !TRACKING_PARAM.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  return keep.length ? `${base}?${new URLSearchParams(keep).toString().toLowerCase()}` : base;
}
