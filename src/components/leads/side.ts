/**
 * Lead helpers shared by the /leads pages. Safe to import from server and
 * client components. The second side (stored as "freelancer", shown with the
 * label from src/config/business.ts) keeps its entries; the UI focuses on
 * the first side's leads.
 */
import { business } from "@/config/business";
import {
  CLIENT_CHANNELS,
  EMAIL_SOURCES_CLIENT,
  EMAIL_SOURCES_FREELANCER,
  FREELANCER_CHANNELS,
  OUT_OF_FUNNEL,
  isWon,
  statusesFor,
  type Side,
} from "@/lib/vocab";

export type { Side };

/** Both sides live under /leads. */
export const SIDE_PATH: Record<Side, string> = { client: "/leads", freelancer: "/leads" };

export const SIDE_COPY: Record<Side, { title: string; one: string; eyebrow: string; wonLabel: string }> = {
  client: { title: "Leads", one: "lead", eyebrow: "Outbound", wonLabel: "Won" },
  freelancer: { title: business.sides.freelancer.plural, one: `${business.sides.freelancer.label.toLowerCase()} lead`, eyebrow: "Outbound", wonLabel: "Onboarded" },
};

/** The quick status buttons on a lead's page. */
export const QUICK_STATUSES: Record<Side, { label: string; status: string }[]> = {
  client: [
    { label: "Replied", status: "Replied" },
    { label: "Call booked", status: "Call booked" },
    { label: "Park", status: "Parked" },
    { label: "Lost", status: "Lost" },
  ],
  freelancer: [
    { label: "Replied", status: "Replied" },
    { label: "Call done", status: "Call done" },
    { label: "Onboarded", status: "Onboarded" },
    { label: "Park", status: "Parked" },
  ],
};

export function channelsFor(side: Side): readonly string[] {
  return side === "client" ? CLIENT_CHANNELS : FREELANCER_CHANNELS;
}

export function emailSourcesFor(side: Side): readonly string[] {
  return side === "client" ? EMAIL_SOURCES_CLIENT : EMAIL_SOURCES_FREELANCER;
}

/** Statuses at or past the won stage ("Won" / "Onboarded" and later). */
export function wonStatuses(side: Side): string[] {
  return statusesFor(side).filter((s) => isWon(side, s));
}

/** Statuses that never need a follow-up: Parked, Lost and won. */
export function noFollowUpStatuses(side: Side): string[] {
  return [...OUT_OF_FUNNEL, ...wonStatuses(side)];
}

export function leadHref(lead: { id: number; side?: string }): string {
  return `/leads/${lead.id}`;
}

/** "Demo Priya · Demo Clinics", or whatever is known. */
export function leadTitle(lead: { id?: number; label?: string; name: string; company: string; side: string }): string {
  if (lead.label) return lead.label;
  const parts = lead.side === "client" ? [lead.name, lead.company] : [lead.name];
  return parts.filter(Boolean).join(" · ") || lead.company || (lead.id ? `Lead #${lead.id}` : "Unnamed lead");
}

/** The short name shown in lists: the team's label, else the person, else the company, else "Lead #12". */
export function leadName(lead: { id: number; label?: string; name: string; company: string }): string {
  return lead.label || lead.name || lead.company || `Lead #${lead.id}`;
}

/** Where we can reach a client lead, from its email, its post and its outreach plan. */
export const REACH_CHANNELS = ["Email", "LinkedIn", "Reddit", "X", "Other"] as const;
export type ReachChannel = (typeof REACH_CHANNELS)[number];

export function reachChannels(lead: { email: string; emailStatus: string; signalLink: string; profileLink: string; channel: string }): ReachChannel[] {
  const out = new Set<ReachChannel>();
  const plan = lead.channel.toLowerCase();
  const links = `${lead.signalLink} ${lead.profileLink}`.toLowerCase();
  if (lead.email && lead.emailStatus !== "Invalid") out.add("Email");
  if (links.includes("linkedin.com") || /linkedin/.test(plan)) out.add("LinkedIn");
  if (links.includes("reddit.com")) out.add("Reddit");
  if (/(^|\/\/|\.)(x|twitter)\.com/.test(links)) out.add("X");
  if (!out.size) out.add("Other");
  return [...out];
}

/** Listener source key → Channels name. */
export const SIGNAL_SOURCE_CHANNEL: Record<string, string> = {
  snitchfeed: "SnitchFeed",
  f5bot: "F5Bot",
  ayewatch: "AyeWatch",
  "google-alerts": "Google Alerts",
  manual: "Added by hand",
  crustdata: "Crustdata",
  theirstack: "TheirStack",
  news: "Funding news",
  research: "Public directories",
  other: "Other",
};

/** One query-string value. */
export function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v ?? "").trim();
}
