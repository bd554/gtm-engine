/**
 * The fields in a lead's "Edit details" section. One list drives the form,
 * server-side parsing and the "edit" timeline entry, so they can't drift apart.
 *
 * Not in here on purpose, because each has its own control on the lead page:
 * status, the reach-out tag (leads.channel), next step + date. The lead type
 * (painPoint) is set by Claude and only shown, never edited by hand.
 */
import { DOMAINS, EMAIL_SOURCES_CLIENT, EMAIL_STATUSES, REPEAT_POTENTIAL, SIGNAL_TYPES, TRACKS } from "@/lib/vocab";

export type LeadFieldKey =
  | "label"
  | "name"
  | "role"
  | "company"
  | "website"
  | "city"
  | "domain"
  | "source"
  | "signalType"
  | "signalDate"
  | "signalLink"
  | "signalText"
  | "fit"
  | "signal"
  | "email"
  | "emailSource"
  | "emailStatus"
  | "notes"
  | "tone"
  | "track"
  | "repeatPotential"
  | "aiSummary";

export type FieldKind = "text" | "textarea" | "link" | "email" | "date" | "select" | "score";

export type FieldSpec = {
  key: LeadFieldKey;
  label: string;
  kind: FieldKind;
  group: string;
  /** Fixed options from vocab (validated on the server). */
  options?: readonly string[];
  /** Options come from the database (channels): accepted as free text, clamped. */
  dynamic?: "sources";
  max?: number;
  hint?: string;
  placeholder?: string;
  /** Span the whole row of the form grid. */
  wide?: boolean;
};

export const TONES = ["playful", "straight"] as const;
const SCORE_OPTIONS = ["0", "1", "2", "3"] as const;

const WHO = "Who they are";
const CONTACT = "Contact";
const POST = "Where we found them";
const WHY = "Why this lead";

const FIELDS: FieldSpec[] = [
  { key: "label", label: "Lead name (for the team)", kind: "text", group: WHO, max: 120, placeholder: "Lead 12, Pune bakery…", hint: "Your own name for tracking. Lists show it; emails still use the person's name." },
  { key: "name", label: "Person", kind: "text", group: WHO, max: 200, placeholder: "Their name" },
  { key: "role", label: "Role", kind: "text", group: WHO, max: 120, placeholder: "Founder, marketing head…" },
  { key: "company", label: "Company", kind: "text", group: WHO, max: 200 },
  { key: "website", label: "Website", kind: "link", group: WHO, placeholder: "example.com" },
  { key: "city", label: "City", kind: "text", group: WHO, max: 100 },
  { key: "domain", label: "Kind of work", kind: "select", group: WHO, options: DOMAINS },

  { key: "email", label: "Email", kind: "email", group: CONTACT, placeholder: "name@company.com" },
  { key: "emailSource", label: "Email found on", kind: "select", group: CONTACT, options: EMAIL_SOURCES_CLIENT },
  { key: "emailStatus", label: "Email checked", kind: "select", group: CONTACT, options: EMAIL_STATUSES },

  { key: "source", label: "Source", kind: "select", group: POST, dynamic: "sources", max: 100 },
  { key: "signalType", label: "Found as", kind: "select", group: POST, options: SIGNAL_TYPES },
  { key: "signalLink", label: "Link to the post", kind: "link", group: POST, placeholder: "Post, job or news link" },
  { key: "signalDate", label: "Posted on", kind: "date", group: POST },
  { key: "signalText", label: "What they wrote", kind: "textarea", group: POST, max: 8000, wide: true },

  { key: "fit", label: "Fit grade", kind: "score", group: WHY, options: SCORE_OPTIONS, hint: "A is our kind of client, D is not our client." },
  { key: "signal", label: "Intent level", kind: "score", group: WHY, options: SCORE_OPTIONS, hint: "1 is asking now with details, 4 is no ask. Fit and Intent set the tier." },
  { key: "aiSummary", label: "Why this lead", kind: "textarea", group: WHY, max: 3000, wide: true, hint: "Why it's a lead, and the angle to take." },
  { key: "tone", label: "Tone for messages", kind: "select", group: WHY, options: TONES },
  { key: "track", label: "Track", kind: "select", group: WHY, options: TRACKS, hint: "“Account to grow”: a strong fit with no ask yet. Moves it to its own tab, with slower follow-ups." },
  { key: "repeatPotential", label: "Would need work", kind: "select", group: WHY, options: REPEAT_POTENTIAL, hint: "For accounts to grow: how often." },
  { key: "notes", label: "Notes", kind: "textarea", group: WHY, max: 5000, wide: true },
];

export function leadFieldSpecs(): FieldSpec[] {
  return FIELDS;
}

/** Groups in order, for rendering. */
export function groupFields(specs: FieldSpec[]): { group: string; fields: FieldSpec[] }[] {
  const out: { group: string; fields: FieldSpec[] }[] = [];
  for (const f of specs) {
    const g = out.find((x) => x.group === f.group);
    if (g) g.fields.push(f);
    else out.push({ group: f.group, fields: [f] });
  }
  return out;
}
