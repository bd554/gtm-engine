"use client";

import { usePathname } from "next/navigation";
import { PageSkeleton } from "@/components/shell/page-skeleton";

/**
 * Shown the moment someone clicks to another section, while the server builds
 * the page, so a click never feels frozen. It also lets
 * Next prefetch every sidebar page's shell in the background, so the switch is
 * instant.
 *
 * Keep loading files OUT of section folders (leads/, reach-out/...): a page's
 * filters and tabs live in its URL, and a loading file there would flash the
 * skeleton on every filter change. Pages one level down that have no URL
 * filters (leads/[id], brief/[date]) have their own.
 */
const TITLES: Record<string, string> = {
  brief: "Brief calendar",
  outbound: "Outbound",
  leads: "Leads",
  "reach-out": "Reach out",
  networking: "Networking",
  inbound: "Inbound",
  content: "Content calendar",
  channels: "Channels",
  tools: "Tools & credits",
  team: "Team",
  settings: "Settings",
};

export default function Loading() {
  const parts = usePathname().split("/").filter(Boolean);
  // Section pages show their real title straight away; deeper pages (one lead, one day) don't guess.
  return <PageSkeleton title={parts.length === 1 ? TITLES[parts[0]] : undefined} />;
}
