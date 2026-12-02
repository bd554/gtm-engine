/**
 * Lead scoring: one rulebook, in code.
 *
 * The AI (the hourly post check, or the daily lead run) only fills in a fact
 * sheet, with a quote from the post for every fact. This file turns the facts
 * into:
 *
 * 1. Gates: fail one and the lead is rejected outright, with the reason shown
 *    in Leads → Rejected (outside your services, a red flag such as selling
 *    instead of buying, outside your market, too old).
 * 2. Fit, 0-100 → grade A-D: is this the right customer?
 * 3. Intent, 0-100 → level 1-4: are they buying now?
 * 4. The grid → a tier: Hot / Warm / Grow (accounts to grow) / Park.
 *
 * The business-specific values (buyer types, ask types, deal shapes, red
 * flags, budget tiers, the minimum deal size, how old a post may be) come from
 * `business.scoring` in src/config/business.ts. The grid and the point rules
 * that hold for any business stay here.
 *
 * A fact with no quote that appears in the post counts as unknown, so the AI
 * can't talk a lead up. Bad signs count without a quote.
 *
 * The stored fit (0-3) is the grade (A=3 … D=0) and signal (0-3) is the
 * intent level (1=3 … 4=0): Park cells all add up to 3 or less, Warm to 4,
 * Hot to 5-6.
 *
 * Pure: no database, no server-only.
 */
import { business, formatMoney } from "@/config/business";
import { outsideLabel, ringFor, SERVICES, type Ring } from "./services";

export const SCORE_VERSION = "v2";
/** No outreach for a stated budget under this (in business.market.currency). */
export const OUTREACH_FLOOR = business.minDealSize;

const keys = <T extends { key: string }>(list: readonly T[], must: string): [string, ...string[]] => {
  const out = list.map((x) => x.key);
  return (out.includes(must) ? out : [...out, must]) as [string, ...string[]];
};

/** Allowed values for each fact, from the business config. */
export const BUYERS = keys(business.scoring.buyers, "unknown");
export const POSTER_ROLES = keys(business.scoring.posterRoles, "unknown");
export const DEAL_SHAPES = keys(business.scoring.dealShapes, "unknown");
export const ASK_TYPES = keys(business.scoring.askTypes, "none");
export const RED_FLAGS = business.scoring.redFlags.map((r) => r.key) as [string, ...string[]];
export const IN_MARKET = ["yes", "likely", "unclear", "no"] as const;

export type Buyer = string;
export type PosterRole = string;
export type DealShape = string;
export type AskType = string;
export type RedFlag = string;
export type InMarket = (typeof IN_MARKET)[number];

/** What the AI read in the post. Quotes are copied word for word from the post, or "". */
export type LeadFacts = {
  /** One of SERVICE_NAMES, or "" if it can't tell. */
  service: string;
  /** What they want, in a few words ("payroll software", "switch from spreadsheets"). */
  serviceAsked: string;
  buyer: Buyer;
  posterRole: PosterRole;
  dealShape: DealShape;
  askType: AskType;
  /** The lowest stated budget in business.market.currency; null = not stated. */
  budget: number | null;
  budgetQuote: string;
  /** What's in scope, as listed. */
  scopeQuote: string;
  /** A date or urgency ("starting next month", "ASAP"). */
  deadlineQuote: string;
  /** Ongoing or repeat need ("monthly", "every quarter", "several teams"). */
  repeatQuote: string;
  /** Proof they can pay: funding, revenue, team size, years running. */
  payEvidenceQuote: string;
  /** A second, separate signal (a funding story, another post): the daily lead run fills it. */
  stackedQuote?: string;
  /** Comments or replies already, if the post shows it; null = unknown. */
  replies: number | null;
  redFlags: RedFlag[];
  /** Is the lead in your market (business.market)? */
  inMarket: InMarket;
};

export type Tier = "Hot" | "Warm" | "Grow" | "Park" | "Reject";
export type Grade = "A" | "B" | "C" | "D";
export type Level = 1 | 2 | 3 | 4;
export type Part = { label: string; points: number };

export type ScoreResult = {
  tier: Tier;
  grade: Grade;
  level: Level;
  /** Stored as leads.fit / leads.signal (0-3). */
  fit: number;
  signal: number;
  fitPoints: number;
  intentPoints: number;
  fitParts: Part[];
  intentParts: Part[];
  ring: Ring | "unknown";
  /** "A1 Hot: Payroll (core service), growing company, scope listed, posted 3 h ago." */
  why: string;
  /** Set when tier is Reject. */
  rejectReason?: string;
  /** Set when a rule (not the grid) parked it, e.g. the minimum deal size. */
  parkReason?: string;
};

export type ScoreContext = {
  /** The post / job text the quotes must come from. "" = can't check (quotes are then not trusted). */
  text: string;
  /** When it was posted (or found). */
  postedAt: Date | null;
  now?: Date;
  /** Another lead from the same company or person in the last 14 days (found by the engine). */
  stacked?: boolean;
};

/* ------------------------------------------------------------------ */
/* Quotes                                                              */
/* ------------------------------------------------------------------ */

const squash = (s: string) =>
  (() => {
    let v = s ?? "";
    // Some listener text arrives URL-encoded ("%E2%80%93"); decode what we can.
    if (/%[0-9a-f]{2}/i.test(v)) {
      try {
        v = decodeURIComponent(v.replace(/%(?![0-9a-f]{2})/gi, "%25"));
      } catch {
        /* keep as is */
      }
    }
    return v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  })();

/** True when `quote` (4+ letters or digits) appears in `text`, ignoring case, spacing and punctuation. */
export function quoteFound(quote: string | undefined, text: string): boolean {
  const q = squash(quote ?? "");
  if (q.length < 4) return false;
  return squash(text).includes(q);
}

/* ------------------------------------------------------------------ */
/* The grid                                                            */
/* ------------------------------------------------------------------ */

const GRID: Record<Grade, [Tier, Tier, Tier, Tier]> = {
  A: ["Hot", "Hot", "Grow", "Grow"],
  B: ["Hot", "Warm", "Grow", "Park"],
  C: ["Warm", "Park", "Park", "Park"],
  D: ["Park", "Park", "Park", "Park"],
};

export function gridTier(grade: Grade, level: Level): Tier {
  return GRID[grade][level - 1];
}

export function gradeOf(points: number): Grade {
  return points >= 75 ? "A" : points >= 55 ? "B" : points >= 35 ? "C" : "D";
}

export function levelOf(points: number): Level {
  return points >= 65 ? 1 : points >= 40 ? 2 : points >= 20 ? 3 : 4;
}

/** Stored fit (0-3) ↔ grade. */
export const fitFromGrade = (g: Grade): number => ({ A: 3, B: 2, C: 1, D: 0 })[g];
export const gradeFromFit = (fit: number): Grade => (["D", "C", "B", "A"] as const)[Math.max(0, Math.min(3, Math.round(fit || 0)))];
/** Stored signal (0-3) ↔ intent level. */
export const signalFromLevel = (l: Level): number => 4 - l;
export const levelFromSignal = (signal: number): Level => (4 - Math.max(0, Math.min(3, Math.round(signal || 0)))) as Level;

/** "A1" from the stored fit and signal. */
export function gradeCode(fit: number, signal: number): string {
  return `${gradeFromFit(fit)}${levelFromSignal(signal)}`;
}

/** The tier the grid gives a stored fit + signal (a person's re-rate, or an old lead). */
export function tierFromScores(fit: number, signal: number): Tier {
  return gridTier(gradeFromFit(fit), levelFromSignal(signal));
}

/* ------------------------------------------------------------------ */
/* Scoring                                                             */
/* ------------------------------------------------------------------ */

function ageText(hours: number): string {
  if (hours < 1) return "posted under an hour ago";
  if (hours < 48) return `posted ${Math.round(hours)} h ago`;
  return `posted ${Math.round(hours / 24)} days ago`;
}

const cfg = business.scoring;
const findKey = <T extends { key: string }>(list: readonly T[], key: string) => list.find((x) => x.key === key);
/** The ask type's kind: ask, hire, trigger or none. */
export function askKind(askType: string): "ask" | "hire" | "trigger" | "none" {
  return findKey(cfg.askTypes, askType)?.kind ?? "none";
}
/** True when the facts describe a full-time hire rather than a purchase (never Hot). */
export function isHire(f: Pick<LeadFacts, "askType" | "dealShape">): boolean {
  return askKind(f.askType) === "hire" || Boolean(findKey(cfg.dealShapes, f.dealShape)?.hire);
}

/** Score a fact sheet. Never throws. */
export function scoreFacts(f: LeadFacts, ctx: ScoreContext): ScoreResult {
  const now = ctx.now ?? new Date();
  const text = ctx.text ?? "";
  const has = (q: string | undefined) => (text ? quoteFound(q, text) : false);
  const ring = ringFor(f.service, f.serviceAsked);
  const hours = ctx.postedAt ? Math.max(0, (now.getTime() - ctx.postedAt.getTime()) / 3_600_000) : null;
  const hire = isHire(f);
  const kind = askKind(f.askType);

  // ---- Fit ----
  const fitParts: Part[] = [];
  const serviceName = SERVICES.find((s) => s.name === f.service)?.name ?? (f.serviceAsked || "service unclear");
  fitParts.push(
    ring === "core"
      ? { label: `${serviceName} (core service)`, points: 30 }
      : ring === "adjacent"
        ? { label: `${serviceName} (adjacent service)`, points: 15 }
        : { label: "Service unclear", points: 10 },
  );
  const buyer = findKey(cfg.buyers, f.buyer);
  fitParts.push({ label: buyer?.label ?? "buyer unclear", points: buyer?.points ?? 10 });

  const budget = f.budget !== null && f.budget > 0 && has(f.budgetQuote) ? f.budget : null;
  if (budget !== null) {
    const tier = [...cfg.budgetTiers].sort((a, b) => b.min - a.min).find((t) => budget >= t.min);
    fitParts.push({ label: `budget ${formatMoney(budget)}`, points: tier?.points ?? 0 });
  } else if (has(f.payEvidenceQuote)) {
    fitParts.push({ label: "can pay (funded, revenue or team)", points: 14 });
  } else {
    fitParts.push({ label: "budget unknown", points: 6 });
  }

  const shape = findKey(cfg.dealShapes, f.dealShape) ?? findKey(cfg.dealShapes, "unknown");
  const hireShape = cfg.dealShapes.find((d) => d.hire);
  const shapePart = hire && !shape?.hire && hireShape ? hireShape : shape;
  fitParts.push(shapePart ? { label: shapePart.label, points: shapePart.points } : { label: "need unclear", points: 10 });
  if (has(f.repeatQuote) || shape?.repeat) fitParts.push({ label: "repeat need", points: 10 });
  if (f.inMarket === "unclear") fitParts.push({ label: `${business.market.name} not confirmed`, points: -10 });

  const fitPoints = Math.max(0, Math.min(100, fitParts.reduce((a, p) => a + p.points, 0)));
  const grade = gradeOf(fitPoints);

  // ---- Intent ----
  const intentParts: Part[] = [];
  const ask = findKey(cfg.askTypes, f.askType);
  intentParts.push(ask ? { label: ask.label, points: ask.points } : { label: "no ask", points: 0 });
  if (has(f.scopeQuote)) intentParts.push({ label: "scope listed", points: 15 });
  if (has(f.deadlineQuote)) intentParts.push({ label: "deadline or urgency", points: 10 });
  if (budget !== null) intentParts.push({ label: "budget stated", points: 10 });
  if (hours !== null) {
    intentParts.push({ label: ageText(hours), points: hours < 24 ? 15 : hours < 72 ? 5 : hours < 168 ? 0 : -15 });
  }
  if (ctx.stacked || has(f.stackedQuote)) intentParts.push({ label: "second signal in 14 days", points: 10 });
  if (f.replies !== null && f.replies >= 25) intentParts.push({ label: `${f.replies} replies already`, points: -10 });

  const intentPoints = Math.max(0, Math.min(100, intentParts.reduce((a, p) => a + p.points, 0)));
  const level = levelOf(intentPoints);

  const base = {
    grade,
    level,
    fit: fitFromGrade(grade),
    signal: signalFromLevel(level),
    fitPoints,
    intentPoints,
    fitParts,
    intentParts,
    ring,
  };
  const code = `${grade}${level}`;
  const top = [
    ...fitParts.filter((p) => p.points > 0).slice(0, 3),
    ...intentParts.filter((p) => p.points > 0 || p.label.startsWith("posted")),
  ].map((p) => p.label);

  // ---- Gates ----
  const reject = (reason: string): ScoreResult => ({ ...base, tier: "Reject", rejectReason: reason, why: `Rejected: ${reason}` });
  if (f.inMarket === "no") return reject(`Not in ${business.market.name}.`);
  if (ring === "outside") {
    const label = outsideLabel(f.serviceAsked);
    return reject(`Outside our services${label ? `: ${label}` : ""}${f.serviceAsked ? ` (${f.serviceAsked})` : ""}.`);
  }
  for (const flag of cfg.redFlags) if (f.redFlags?.includes(flag.key)) return reject(flag.reason);
  if (hours !== null) {
    const maxDays = kind === "trigger" || kind === "none" ? cfg.maxAgeDays.trigger : hire ? cfg.maxAgeDays.hire : cfg.maxAgeDays.ask;
    if (hours > maxDays * 24) return reject(`Too old (posted ${Math.round(hours / 24)} days ago; we answer asks up to ${maxDays} days old).`);
  }

  // ---- Tier ----
  let tier = gridTier(grade, level);
  // A full-time hire is a buying signal for the function, not a direct ask: never Hot.
  if (hire && tier === "Hot") tier = "Warm";
  let parkReason: string | undefined;
  if (budget !== null && budget < OUTREACH_FLOOR && tier !== "Park") {
    tier = "Park";
    parkReason = `Budget ${formatMoney(budget)} is under the ${formatMoney(OUTREACH_FLOOR)} minimum deal size.`;
  }
  const why = `${code} ${tier}: ${parkReason ?? top.join(", ")}.`.replace(/\.\.$/, ".");
  return { ...base, tier, why, parkReason };
}

/** A neutral fact sheet (everything unknown), for old leads and tests. */
export function emptyFacts(): LeadFacts {
  return {
    service: "",
    serviceAsked: "",
    buyer: "unknown",
    posterRole: "unknown",
    dealShape: "unknown",
    askType: "none",
    budget: null,
    budgetQuote: "",
    scopeQuote: "",
    deadlineQuote: "",
    repeatQuote: "",
    payEvidenceQuote: "",
    stackedQuote: "",
    replies: null,
    redFlags: [],
    inMarket: "unclear",
  };
}

/** Tier words for people (Slack, badges). */
export const TIER_HINT: Record<Tier, string> = {
  Hot: "reply within the hour",
  Warm: "reach out today",
  Grow: "no pitch yet: build the relationship",
  Park: "no email or DM",
  Reject: "not for us",
};
