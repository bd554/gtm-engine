/**
 * Every dropdown value the app uses, in one place. Business-specific words
 * (side labels, lead domains) come from src/config/business.ts.
 */
import { business, BUSINESS_DOMAINS } from "@/config/business";

/** Stored side keys. "client" = buyers; "freelancer" = the second side (partners in the example config). */
export const SIDES = ["client", "freelancer"] as const;
export type Side = (typeof SIDES)[number];
/** What the app shows for each side ("Customer", "Partner"). */
export const SIDE_LABEL: Record<Side, string> = { client: business.sides.client.label, freelancer: business.sides.freelancer.label };

/** Lead domains: the service groups in the business config, then "Other". */
export const DOMAINS = BUSINESS_DOMAINS as readonly [string, ...string[]];

/** Lead tracks. "" is a normal lead. */
export const GROW_TRACK = "Account to grow";
export const TRACKS = [GROW_TRACK] as const;
/** How often an account to grow would need work. */
export const REPEAT_POTENTIAL = ["Monthly", "Occasional", "One-off"] as const;

/** Client (customer) funnel, in order. "Won" = won. Parked and Lost sit outside the funnel. */
export const CLIENT_STATUSES = [
  "New",
  "MQL",
  "Contacted",
  "Replied",
  "Call booked",
  "Demo done",
  "Won",
  "Parked",
  "Lost",
] as const;
export const CLIENT_FUNNEL = CLIENT_STATUSES.slice(0, 7);
export const CLIENT_WON = "Won";

/** The second side's funnel (partners in the example config), in order. "Onboarded" = won. */
export const FREELANCER_STATUSES = [
  "Found",
  "Contacted",
  "Replied",
  "Call done",
  "Applied",
  "Approved",
  "Onboarded",
  "First deal",
  "Parked",
  "Lost",
] as const;
export const FREELANCER_FUNNEL = FREELANCER_STATUSES.slice(0, 8);
export const FREELANCER_WON = "Onboarded";

export const OUT_OF_FUNNEL = ["Parked", "Lost"] as const;

/**
 * Client leads scoring this or less (Fit + Signal, 0-6) are parked: no email, no DM,
 * no Slack ping. They stay visible in Leads → Rejected, where the team can re-rate
 * them; a re-rate to 4 or more moves the lead back to New, and the daily lead run
 * learns from the change.
 */
export const PARK_MAX_SCORE = 3;

export function statusesFor(side: Side): readonly string[] {
  return side === "client" ? CLIENT_STATUSES : FREELANCER_STATUSES;
}
export function funnelFor(side: Side): readonly string[] {
  return side === "client" ? CLIENT_FUNNEL : FREELANCER_FUNNEL;
}
export function firstStatus(side: Side): string {
  return side === "client" ? "New" : "Found";
}
/** Has this lead reached the "won" stage (or beyond)? */
export function isWon(side: Side, status: string): boolean {
  const funnel = funnelFor(side);
  const won = side === "client" ? CLIENT_WON : FREELANCER_WON;
  return funnel.indexOf(status) >= funnel.indexOf(won);
}
/** Has this lead been contacted (Contacted stage or beyond, or Parked/Lost after contact)? */
export function stageIndex(side: Side, status: string): number {
  return funnelFor(side).indexOf(status);
}

export const SIGNAL_TYPES = [
  "Public ask",
  "Job post",
  "Funding",
  "Visible gap",
  "New company",
  "Referral",
  "Inbound",
  "Company post",
] as const;

export const EMAIL_SOURCES_CLIENT = [
  "Apollo",
  "Hunter",
  "Prospeo",
  "Lusha",
  "Crustdata",
  "Company website",
  "Public post",
] as const;
export const EMAIL_SOURCES_FREELANCER = [
  "Apollo",
  "Hunter",
  "Prospeo",
  "Lusha",
  "Crustdata",
  "Portfolio site",
  "Public post",
] as const;
export const EMAIL_STATUSES = ["Verified", "Unverified", "Invalid", "None"] as const;

export const CLIENT_CHANNELS = [
  "Email + LinkedIn note",
  "Email",
  "LinkedIn note",
  "Public reply",
  "Contact page",
] as const;
export const FREELANCER_CHANNELS = [
  "LinkedIn note",
  "Email",
  "WhatsApp",
  "Call",
  "Community intro",
  "Public reply",
] as const;

export const OUTBOX_TYPES = ["First email", "Follow-up 1", "Follow-up 2", "Reply"] as const;
export const OUTBOX_STATUSES = ["Drafted", "Sent", "Skipped", "Bounced", "Replied", "Opted out"] as const;

export const CONTACT_CHANNELS = [
  "Email + LinkedIn note",
  "Email",
  "LinkedIn note",
  "Public reply",
  "Contact page",
  "Call",
  "WhatsApp",
] as const;
export const CONTACT_OUTCOMES = [
  "No reply",
  "Replied",
  "Call booked",
  "Won",
  "Not interested",
  "Bounced",
] as const;

export const SUPPRESSION_REASONS = ["Not interested", "Bounced", "Opted out", "Complaint", "Manual"] as const;

/**
 * Where a post came from. crustdata, theirstack, news and research are candidates the
 * daily lead run looked at and dropped (score 0-2 or failed the check); it posts them
 * here, already rejected, so the team sees them in Leads → Rejected.
 */
export const SIGNAL_SOURCES = ["snitchfeed", "f5bot", "ayewatch", "google-alerts", "manual", "crustdata", "theirstack", "news", "research", "other"] as const;
export const SIGNAL_PLATFORMS = ["linkedin", "reddit", "x", "hn", "web", "other"] as const;
export const SIGNAL_STATUSES = ["new", "lead", "rejected", "duplicate", "error"] as const;

/* Inbound */
export const PLATFORMS = ["linkedin", "instagram", "x"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_LABEL: Record<string, string> = {
  linkedin: "LinkedIn",
  instagram: "Instagram",
  x: "X",
  reddit: "Reddit",
  hn: "Hacker News",
  web: "Web",
  other: "Other",
};

export const POST_TYPES = [
  "Founder story",
  "Customer story",
  "Customer problem",
  "Industry take",
  "Behind the build",
  "Series",
  "Product update",
  "Community",
  "Lead magnet",
  "Ask or hiring",
] as const;
export const POST_STATUSES = ["Idea", "Scripted", "Shot", "Edited", "Scheduled", "Posted"] as const;
export const FORMATS = ["Text", "Image", "Carousel", "Reel", "Video", "Poll"] as const;

export const CHANNEL_STATUSES = ["Active", "Idle", "Not started", "Stopped"] as const;
export const CHANNEL_DIRECTIONS = ["Inbound", "Outbound"] as const;
/** A channel or playbook row is for one side, or both (stored as the side labels). */
export const CHANNEL_SIDES = [SIDE_LABEL.client, SIDE_LABEL.freelancer, "Both"] as [string, ...string[]];
export const LEAD_QUALITY = ["High", "Medium", "Low"] as const;

/* Brief / library / network */
export const VIDEO_STATUSES = ["new", "saved", "watched", "skipped"] as const;
export const FOUNDER_STATUSES = ["suggested", "requested", "connected", "talked", "skipped"] as const;

/** Tools whose credits we track, with how they are counted. */
export const TOOLS = [
  { key: "crustdata", label: "Crustdata", unit: "credits" },
  { key: "apollo", label: "Apollo", unit: "credits" },
  { key: "hunter", label: "Hunter", unit: "credits" },
  { key: "prospeo", label: "Prospeo", unit: "credits" },
  { key: "lusha", label: "Lusha", unit: "credits" },
  { key: "theirstack", label: "TheirStack", unit: "jobs" },
  { key: "snitchfeed", label: "SnitchFeed", unit: "credits" },
  { key: "anthropic", label: "Claude API", unit: "USD" },
] as const;

/** Lead tools with a daily cap (Settings → Tool limits; the morning brief reads them). Claude has its own daily budget. */
export const DAILY_CAP_TOOLS = ["crustdata", "theirstack", "apollo", "hunter", "prospeo", "lusha"] as const;
