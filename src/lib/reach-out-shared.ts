/** Reach-out tags, safe to import from client components too (see reach-out.ts). */

export const REACH_OUT_METHODS = ["Email", "LinkedIn DM", "Reply on post", "Call", "Other"] as const;
export type ReachOutMethod = (typeof REACH_OUT_METHODS)[number];

function platformOf(link: string): "linkedin" | "reddit" | "x" | "hn" | "other" {
  const l = link.toLowerCase();
  if (l.includes("linkedin.com")) return "linkedin";
  if (l.includes("reddit.com")) return "reddit";
  if (l.includes("x.com/") || l.includes("twitter.com")) return "x";
  if (l.includes("news.ycombinator.com")) return "hn";
  return "other";
}

/** How we'll reach this lead: its stored tag, or one worked out from what we know. */
export function reachOutMethod(lead: { channel: string; email: string; signalLink: string; replyDraft?: string }): ReachOutMethod {
  const c = lead.channel.trim().toLowerCase();
  const exact = REACH_OUT_METHODS.find((m) => m.toLowerCase() === c);
  if (exact) return exact;
  if (c.includes("email")) return "Email";
  if (c.includes("linkedin")) return "LinkedIn DM";
  if (c.includes("public reply") || c.includes("reply") || c.includes("comment")) return "Reply on post";
  if (c.includes("call") || c.includes("whatsapp")) return "Call";
  if (c) return "Other";
  if (lead.email.trim()) return "Email";
  const p = platformOf(lead.signalLink);
  // The post check's drafted reply says where it goes ("— Post as a comment..." / "— Send as a DM...").
  const draft = lead.replyDraft ?? "";
  if (/\n— Post as a comment/.test(draft)) return "Reply on post";
  // A DM drafted for a lead with no public post (a job listing, a project board) is a LinkedIn DM too.
  if (/\n— Send as a DM/.test(draft)) return p === "linkedin" || p === "other" ? "LinkedIn DM" : "Other";
  if (p === "reddit" || p === "x" || p === "hn") return "Reply on post";
  return "LinkedIn DM";
}

/** Badge colour per tag. */
export const REACH_OUT_TONE: Record<ReachOutMethod, "brand" | "ok" | "warn" | "idle" | "plain"> = {
  Email: "brand",
  "LinkedIn DM": "ok",
  "Reply on post": "warn",
  Call: "plain",
  Other: "idle",
};
