/**
 * Metric fields and rate maths for content, shared by server pages and the
 * screenshot client component (no server imports here).
 */
import { business } from "@/config/business";

export type PostMetricKey =
  | "impressions"
  | "reach"
  | "avgWatchSec"
  | "reactions"
  | "comments"
  | "shares"
  | "saves"
  | "profileVisits"
  | "follows"
  | "dms"
  | "websiteClicks"
  | "clientLeads"
  | "freelancerSignups";

export const POST_METRIC_FIELDS: { key: PostMetricKey; label: string; short: string; decimals?: boolean; fromScreenshot: boolean }[] = [
  { key: "impressions", label: "Impressions or views", short: "Impr.", fromScreenshot: true },
  { key: "reach", label: "Reach", short: "Reach", fromScreenshot: true },
  { key: "avgWatchSec", label: "Avg watch time (sec)", short: "Watch (s)", decimals: true, fromScreenshot: true },
  { key: "reactions", label: "Reactions or likes", short: "Reactions", fromScreenshot: true },
  { key: "comments", label: "Comments", short: "Comments", fromScreenshot: true },
  { key: "shares", label: "Shares or reposts", short: "Shares", fromScreenshot: true },
  { key: "saves", label: "Saves", short: "Saves", fromScreenshot: true },
  { key: "profileVisits", label: "Profile visits", short: "Profile", fromScreenshot: true },
  { key: "follows", label: "Follows", short: "Follows", fromScreenshot: true },
  { key: "dms", label: "DMs", short: "DMs", fromScreenshot: true },
  { key: "websiteClicks", label: "Website clicks", short: "Clicks", fromScreenshot: true },
  { key: "clientLeads", label: `${business.sides.client.label} leads`, short: `${business.sides.client.label} leads`, fromScreenshot: false },
  { key: "freelancerSignups", label: `${business.sides.freelancer.label} sign-ups`, short: "Sign-ups", fromScreenshot: false },
];

export type AccountMetricKey = "followers" | "profileViews" | "searchAppearances" | "impressionsWeek";

export const ACCOUNT_METRIC_FIELDS: { key: AccountMetricKey; label: string }[] = [
  { key: "followers", label: "Followers" },
  { key: "profileViews", label: "Profile views" },
  { key: "searchAppearances", label: "Search appearances" },
  { key: "impressionsWeek", label: "Impressions that week" },
];

type Nums = Partial<Record<PostMetricKey, number | null>>;

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

const known = (v: number | null | undefined) => typeof v === "number" && Number.isFinite(v);

/**
 * Engagement rate parts: (reactions + comments + shares + saves) / impressions. Use with fmtPct.
 * den is 0 (so fmtPct shows "–") without impressions, or when none of the four were logged.
 */
export function engagementParts(m: Nums | null | undefined): { num: number; den: number } {
  if (!m || ![m.reactions, m.comments, m.shares, m.saves].some(known)) return { num: 0, den: 0 };
  return { num: n(m.reactions) + n(m.comments) + n(m.shares) + n(m.saves), den: n(m.impressions) };
}

/**
 * Conversion rate parts: (first-side leads + second-side sign-ups) / impressions. Use with fmtPct.
 * den is 0 ("–") without impressions, or when neither leads nor sign-ups were logged.
 */
export function conversionParts(m: Nums | null | undefined): { num: number; den: number } {
  if (!m || ![m.clientLeads, m.freelancerSignups].some(known)) return { num: 0, den: 0 };
  return { num: n(m.clientLeads) + n(m.freelancerSignups), den: n(m.impressions) };
}

/** Engagement rate as a fraction, or null without impressions. */
export function engagementRate(m: Nums | null | undefined): number | null {
  const { num, den } = engagementParts(m);
  return den > 0 ? num / den : null;
}

/** The numbers you can fix by hand on a post (the rest are kept from the latest snapshot). */
export const NUMBER_FIELDS: { key: PostMetricKey; label: string }[] = [
  { key: "impressions", label: "Impressions" },
  { key: "reactions", label: "Likes" },
  { key: "comments", label: "Comments" },
  { key: "shares", label: "Shares" },
  { key: "saves", label: "Saves" },
  { key: "clientLeads", label: "Client leads" },
];
