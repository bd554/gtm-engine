/**
 * The shape of a daily brief. Claude's morning run POSTs this to
 * /api/ingest/brief; the Today page and the archive render it. Every section is
 * optional, so a partial brief (say, Gmail wasn't reachable) still shows.
 */
import { z } from "zod";

const url = z.string().trim().max(2000);

export const ActionItem = z.object({
  text: z.string().trim().min(1).max(600),
  /** Who or what it came from: "Gmail: Priya (Acme)", "Calendar", "Leads" */
  from: z.string().trim().max(200).optional().default(""),
  /** Gmail thread link or any link that helps act on it */
  link: url.optional().default(""),
  /** "YYYY-MM-DD" if there's a deadline */
  due: z.string().trim().max(10).optional().default(""),
  priority: z.enum(["high", "normal", "low"]).optional().default("normal"),
});

export const TopEmail = z.object({
  from: z.string().trim().max(200),
  subject: z.string().trim().max(300),
  /** One line: why it matters / what to do */
  why: z.string().trim().max(600).optional().default(""),
  link: url.optional().default(""),
  needsReply: z.boolean().optional().default(false),
});

export const Lesson = z.object({
  /** "product" | "marketing" */
  kind: z.enum(["product", "marketing"]).default("marketing"),
  title: z.string().trim().max(200),
  /** The lesson itself, in plain words (markdown-light: paragraphs and "- " bullets) */
  body: z.string().trim().max(5000),
  /** One concrete way to apply it at the company this week */
  tryThis: z.string().trim().max(800).optional().default(""),
  sources: z.array(z.object({ title: z.string().trim().max(200), url })).max(5).optional().default([]),
});

export const FounderSuggestion = z.object({
  name: z.string().trim().min(1).max(120),
  company: z.string().trim().max(160).optional().default(""),
  role: z.string().trim().max(160).optional().default(""),
  linkedinUrl: url.optional().default(""),
  location: z.string().trim().max(120).optional().default(""),
  why: z.string().trim().max(600).optional().default(""),
  /** Suggested connection note in the founder's voice (sent by hand) */
  note: z.string().trim().max(300).optional().default(""),
});

export const VideoPick = z.object({
  title: z.string().trim().min(1).max(300),
  url,
  channel: z.string().trim().max(160).optional().default(""),
  durationMin: z.number().int().min(0).max(1000).optional(),
  why: z.string().trim().max(600).optional().default(""),
  topic: z.string().trim().max(60).optional().default(""),
});

export const NewsItem = z.object({
  title: z.string().trim().min(1).max(300),
  source: z.string().trim().max(120).optional().default(""),
  url: url.optional().default(""),
  /** Two lines: what happened, and why it matters to the company */
  summary: z.string().trim().max(1000).optional().default(""),
});

export const LeadsSummary = z.object({
  clientsAdded: z.number().int().min(0).optional().default(0),
  freelancersAdded: z.number().int().min(0).optional().default(0),
  emailsDrafted: z.number().int().min(0).optional().default(0),
  followUpsDue: z.number().int().min(0).optional().default(0),
  publicReplies: z.number().int().min(0).optional().default(0),
  crustdataCreditsUsed: z.number().min(0).optional().default(0),
  /** Free text: highlights, what worked, what was skipped and why */
  notes: z.string().trim().max(3000).optional().default(""),
});

export const BriefContent = z.object({
  /** One line at the top: the single most important thing today */
  headline: z.string().trim().max(300).optional().default(""),
  doToday: z.array(z.string().trim().max(400)).max(15).optional().default([]),
  actionItems: z.array(ActionItem).max(30).optional().default([]),
  topEmails: z.array(TopEmail).max(15).optional().default([]),
  lesson: Lesson.optional(),
  founders: z.array(FounderSuggestion).max(10).optional().default([]),
  videos: z.array(VideoPick).max(10).optional().default([]),
  news: z
    .object({
      entrepreneurial: z.array(NewsItem).max(10).optional().default([]),
      domain: z.array(NewsItem).max(10).optional().default([]),
    })
    .optional()
    .default({ entrepreneurial: [], domain: [] }),
  leads: LeadsSummary.optional(),
  /** Steps that failed or were skipped, and why */
  skipped: z.array(z.string().trim().max(400)).max(20).optional().default([]),
});

export type BriefContent = z.infer<typeof BriefContent>;

/**
 * The brief can come in two parts from two morning runs: the founder brief
 * (inbox, calendar, people, news, lesson, video) and the daily lead run (lead
 * numbers, headline, do-today). Each run posts its own
 * `part`; re-posting a part replaces only that part. A post with no `part`
 * replaces the whole brief, as before.
 */
export const BRIEF_PARTS = ["founder", "leads"] as const;
export type BriefPart = (typeof BRIEF_PARTS)[number];

export const BriefPayload = z.object({
  /** IST date "YYYY-MM-DD"; defaults to today */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  summary: z.string().trim().max(1000).optional().default(""),
  part: z.enum(BRIEF_PARTS).optional(),
  content: BriefContent,
});
export type BriefPayload = z.infer<typeof BriefPayload>;

/** What a brief row stores per part, under the content's `_parts` key (readBrief ignores it). */
export type StoredPart = { content: BriefContent; summary: string };
export type StoredParts = Partial<Record<BriefPart, StoredPart>>;

/** The parts stored in a brief row's content, if any. */
export function readParts(raw: unknown): StoredParts {
  const parts = raw && typeof raw === "object" ? (raw as { _parts?: unknown })._parts : undefined;
  if (!parts || typeof parts !== "object") return {};
  const out: StoredParts = {};
  for (const p of BRIEF_PARTS) {
    const v = (parts as Record<string, unknown>)[p];
    if (!v || typeof v !== "object") continue;
    const c = BriefContent.safeParse((v as { content?: unknown }).content);
    if (c.success) out[p] = { content: c.data, summary: String((v as { summary?: unknown }).summary ?? "").slice(0, 1000) };
  }
  return out;
}

const PRIORITY_ORDER = { high: 0, normal: 1, low: 2 } as const;

function uniqueBy<T>(items: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((t) => {
    const k = key(t).trim().toLowerCase();
    if (!k) return true;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * One brief from its parts. The lead run's headline and do-today lines come
 * first (public asks lose value by the hour), then the founder brief's; action
 * items are sorted high priority first; everything else is the founder brief's
 * with anything the lead run added after it. Caps are applied by the schema.
 */
export function combineParts(parts: StoredParts): { content: BriefContent; summary: string } {
  const f = parts.founder?.content ?? BriefContent.parse({});
  const l = parts.leads?.content ?? BriefContent.parse({});
  const actionItems = uniqueBy([...l.actionItems, ...f.actionItems], (a) => a.text)
    .map((a, i) => ({ a, i }))
    .sort((x, y) => PRIORITY_ORDER[x.a.priority] - PRIORITY_ORDER[y.a.priority] || x.i - y.i)
    .map((x) => x.a);
  const content = BriefContent.parse({
    headline: l.headline || f.headline,
    doToday: uniqueBy([...l.doToday, ...f.doToday], (t) => t).slice(0, 15),
    actionItems: actionItems.slice(0, 30),
    topEmails: uniqueBy([...f.topEmails, ...l.topEmails], (e) => e.link || `${e.from}|${e.subject}`).slice(0, 15),
    lesson: f.lesson ?? l.lesson,
    founders: uniqueBy([...f.founders, ...l.founders], (p) => p.linkedinUrl || `${p.name}|${p.company}`).slice(0, 10),
    videos: uniqueBy([...f.videos, ...l.videos], (v) => v.url).slice(0, 10),
    news: {
      entrepreneurial: uniqueBy([...f.news.entrepreneurial, ...l.news.entrepreneurial], (n) => n.url || n.title).slice(0, 10),
      domain: uniqueBy([...f.news.domain, ...l.news.domain], (n) => n.url || n.title).slice(0, 10),
    },
    leads: l.leads ?? f.leads,
    skipped: [...l.skipped, ...f.skipped].slice(0, 20),
  });
  const summary = [parts.leads?.summary, parts.founder?.summary]
    .map((x) => (x ?? "").trim())
    .filter(Boolean)
    .join(" ")
    .slice(0, 1000);
  return { content, summary };
}

/** Read stored JSON safely (old or partial briefs still render). */
export function readBrief(raw: unknown): BriefContent {
  const parsed = BriefContent.safeParse(raw);
  return parsed.success ? parsed.data : BriefContent.parse({});
}
