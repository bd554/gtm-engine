/**
 * The services radius: what you deliver, ringed by how central it is.
 *
 * - core: what you sell best.
 * - adjacent: you can deliver it, but it isn't the main thing.
 * - outside: not yours. Posts asking for these are rejected outright, never parked.
 *
 * The list itself lives in src/config/business.ts (`services` and
 * `outsideWork`); this file only reads it.
 *
 * Pure data and helpers, no server-only, so scripts and tests can use it.
 */
import { business, type Service, type ServiceRing } from "@/config/business";

export type Ring = ServiceRing | "outside";
export type { Service };

export const SERVICES: readonly Service[] = business.services;

/** Picked when the work isn't on the list at all: always outside the radius. */
export const OTHER_SERVICE = "Other (not on our list)";

export const SERVICE_NAMES: [string, ...string[]] = [OTHER_SERVICE, ...SERVICES.map((s) => s.name)];

/**
 * Why the asked-for work is outside the radius, or "" if it isn't. Matched
 * against what the post asks for, not the whole post, so a company in an
 * unrelated industry that needs something on the list is still a lead.
 */
export function outsideLabel(asked: string): string {
  const a = (asked ?? "").trim();
  if (!a) return "";
  return business.outsideWork.find((o) => o.pattern.test(a))?.label ?? "";
}

/** The ring for a picked service name and the free-text ask. "" service = unknown. */
export function ringFor(service: string, asked: string): Ring | "unknown" {
  if (outsideLabel(asked)) return "outside";
  if (service === OTHER_SERVICE) return "outside";
  const s = SERVICES.find((x) => x.name.toLowerCase() === (service ?? "").trim().toLowerCase());
  return s ? s.ring : "unknown";
}

/** The radius as prompt text: "- Payroll: Payroll (monthly payroll, ...); ..." */
export function radiusForPrompt(): string {
  const groups = new Map<string, Service[]>();
  for (const s of SERVICES) groups.set(s.group, [...(groups.get(s.group) ?? []), s]);
  return [...groups.entries()]
    .map(([group, list]) => `- ${group}: ${list.map((s) => `${s.name} (${s.covers})${s.ring === "adjacent" ? " [adjacent]" : ""}`).join("; ")}`)
    .join("\n");
}

/** The lead domain (a service group) for a service name, so lead.domain stays filled. */
export function domainForService(service: string): string {
  const s = SERVICES.find((x) => x.name.toLowerCase() === (service ?? "").trim().toLowerCase());
  return s?.group ?? "Other";
}
