/**
 * The one door every lead comes through: the manual "Add lead" form, Claude's
 * pushes to /api/ingest/leads, and the hourly listener curation all call
 * `addLead`. It normalises, drops duplicates, refuses anyone on the
 * never-email list or already pitched, scores, records the timeline and pings
 * Slack.
 */
import "server-only";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Lead, NewLead } from "@/db/schema";
import { bareDomain, clampInt, FREE_MAIL_DOMAINS, normCompany, normEmail, normLink } from "./format";
import { SCORE_VERSION, scoreFacts, tierFromScores, type LeadFacts, type ScoreResult, type Tier } from "./score";
import { domainForService } from "./services";
import { notifyLeadUpdate, notifyNewLead } from "./notify";
import { istDateTime, todayIST } from "./dates";
import { firstStatus, GROW_TRACK, isWon, PARK_MAX_SCORE, statusesFor, type Side } from "./vocab";
import { firstOf, userIdByEmail } from "./people";

export type LeadInput = Partial<Omit<NewLead, "id" | "side" | "createdAt" | "updatedAt" | "score" | "dedupeKey" | "facts">> & {
  side: Side;
  /**
   * The fact sheet the AI read from the post. When
   * given, the engine scores the lead from it (src/lib/score.ts) and any fit /
   * signal sent along is ignored: one rulebook, in code.
   */
  facts?: LeadFacts;
  /** When the post went up (for freshness). Defaults to signalDate, else now. */
  postedAt?: Date | null;
};

export type AddLeadResult =
  | { status: "created"; lead: Lead }
  | { status: "duplicate"; leadId: number; reason: string }
  | { status: "suppressed"; reason: string }
  | { status: "already_contacted"; reason: string }
  | { status: "invalid"; reason: string }
  /** A scoring gate failed (outside our services, a red flag, outside the market, too old). Nothing saved. */
  | { status: "rejected"; reason: string; score: ScoreResult };

/** The key that decides "same lead": the post link, else the email, else side + company + person. */
export function dedupeKeyFor(input: Pick<LeadInput, "side" | "signalLink" | "email" | "company" | "name" | "profileLink">): string {
  const link = normLink(input.signalLink);
  if (link) return `link:${link}`;
  const email = normEmail(input.email);
  if (email) return `email:${email}`;
  const profile = (input.profileLink ?? "").trim().toLowerCase().replace(/[?#].*$/, "").replace(/\/$/, "");
  if (profile) return `profile:${profile}`;
  const company = normCompany(input.company);
  const person = (input.name ?? "").trim().toLowerCase();
  if (company || person) return `${input.side}:${company}:${person}`;
  return "";
}

/** Is this email / domain / company on the never-email list? Returns the reason or null. */
export async function suppressionReason(opts: { email?: string | null; website?: string | null; company?: string | null }): Promise<string | null> {
  try {
    const db = await getDb();
    const email = normEmail(opts.email);
    const emailDomain = email ? email.split("@")[1] : "";
    const domain = bareDomain(opts.website) || (emailDomain && !FREE_MAIL_DOMAINS.has(emailDomain) ? emailDomain : "");
    const company = normCompany(opts.company);
    const conds = [
      email ? and(eq(schema.suppression.kind, "email"), eq(schema.suppression.value, email)) : undefined,
      domain ? and(eq(schema.suppression.kind, "domain"), eq(schema.suppression.value, domain)) : undefined,
      company ? and(eq(schema.suppression.kind, "company"), eq(schema.suppression.value, company)) : undefined,
    ].filter(Boolean);
    if (!conds.length) return null;
    const row = await db.query.suppression.findFirst({ where: or(...conds) });
    return row ? `${row.reason} (${row.kind}: ${row.value})` : null;
  } catch (error) {
    console.error("suppressionReason database error:", error);
    return null;
  }
}

/** Has this person or company already been pitched? (Contacted list) */
export async function previouslyContacted(opts: { email?: string | null; company?: string | null; side: Side }): Promise<string | null> {
  try {
    const db = await getDb();
    const email = normEmail(opts.email);
    const company = (opts.company ?? "").trim();
    const conds = [
      email ? eq(sql`lower(${schema.contacted.email})`, email) : undefined,
      company && opts.side === "client" ? eq(sql`lower(${schema.contacted.company})`, company.toLowerCase()) : undefined,
    ].filter(Boolean);
    if (!conds.length) return null;
    const row = await db.query.contacted.findFirst({ where: or(...conds) });
    return row ? `Already contacted on ${row.contactedOn} by ${row.channel || "unknown channel"} (${row.outcome})` : null;
  } catch (error) {
    console.error("previouslyContacted database error:", error);
    return null;
  }
}

/**
 * Stacking (scoring v2): another client lead from the same company or the same
 * person in the last 14 days is a second, separate signal.
 */
async function hasRecentSibling(opts: { company: string; profileLink?: string | null; dedupeKey: string }): Promise<boolean> {
  try {
    const company = normCompany(opts.company);
    const profile = (opts.profileLink ?? "").trim();
    if (!company && !profile) return false;
    const db = await getDb();
    const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const row = await db
      .select({ id: schema.leads.id })
      .from(schema.leads)
      .where(
        and(
          eq(schema.leads.side, "client"),
          sql`${schema.leads.createdAt} >= ${since}::timestamptz`,
          sql`${schema.leads.dedupeKey} <> ${opts.dedupeKey}`,
          or(
            company ? sql`lower(trim(${schema.leads.company})) = ${company}` : undefined,
            profile ? eq(schema.leads.profileLink, profile) : undefined,
          ),
        ),
      )
      .limit(1);
    return row.length > 0;
  } catch (error) {
    console.error("hasRecentSibling database error:", error);
    return false;
  }
}

/** The stored fact sheet: the facts, the points and when it was scored. */
export function factsRecord(facts: LeadFacts, r: ScoreResult): Record<string, unknown> {
  return { ...facts, fitParts: r.fitParts, intentParts: r.intentParts, ring: r.ring, grade: r.grade, level: r.level, scoredAt: new Date().toISOString(), version: SCORE_VERSION };
}

/** Add one lead. `actor` is a user email, "claude" or "listener:<source>". */
export async function addLead(
  input: LeadInput,
  actor: string,
  opts: { notify?: boolean; allowContacted?: boolean } = {},
): Promise<AddLeadResult> {
  const db = await getDb();
  const side: Side = input.side === "freelancer" ? "freelancer" : "client";
  const email = normEmail(input.email);
  const name = (input.name ?? "").trim();
  const company = (input.company ?? "").trim();
  if (!name && !company && !input.signalLink && !email && !input.profileLink) {
    return { status: "invalid", reason: "A lead needs at least a name, company, email or link." };
  }

  const dedupeKey = dedupeKeyFor({ ...input, side, email });
  const existing = await db.query.leads.findFirst({ where: eq(schema.leads.dedupeKey, dedupeKey) });
  if (existing) return { status: "duplicate", leadId: existing.id, reason: `Same ${dedupeKey.split(":")[0]} as lead #${existing.id}` };
  if (email) {
    const sameEmail = await db.query.leads.findFirst({ where: and(eq(schema.leads.email, email), eq(schema.leads.side, side)) });
    if (sameEmail) return { status: "duplicate", leadId: sameEmail.id, reason: `Same email as lead #${sameEmail.id}` };
  }

  const blocked = await suppressionReason({ email, website: input.website, company });
  if (blocked) return { status: "suppressed", reason: `On the never-email list: ${blocked}` };

  if (!opts.allowContacted) {
    const seen = await previouslyContacted({ email, company, side });
    if (seen) return { status: "already_contacted", reason: seen };
  }

  const statuses = statusesFor(side);
  let status = input.status && statuses.includes(input.status) ? input.status : firstStatus(side);
  const byHand = (input.addedBy ?? (actor.includes("@") ? "manual" : actor)) === "manual";
  const { facts, postedAt: postedIn, ...rest } = input;

  // Scoring v2: the engine scores client leads from the fact sheet.
  let fit = clampInt(input.fit, 0, 3, 0);
  let signal = clampInt(input.signal, 0, 3, 0);
  let tier: Tier | "" = "";
  let track = input.track ?? "";
  let scored: ScoreResult | null = null;
  let parkNote = "";
  if (side === "client" && facts) {
    const postedAt = postedIn ?? (input.signalDate ? istDateTime(input.signalDate, "09:00") : null);
    const stacked = await hasRecentSibling({ company, profileLink: input.profileLink, dedupeKey });
    scored = scoreFacts(facts, { text: [input.signalText, input.notes].filter(Boolean).join("\n"), postedAt, stacked });
    if (scored.tier === "Reject") return { status: "rejected", reason: scored.rejectReason ?? "Rejected by the scoring rules.", score: scored };
    fit = scored.fit;
    signal = scored.signal;
    tier = scored.tier;
    if (scored.parkReason) parkNote = scored.parkReason;
  } else if (side === "client") {
    tier = tierFromScores(fit, signal);
  }
  // Grow = a strong-fit business with no live ask: the accounts-to-grow track.
  if (side === "client" && tier === "Grow" && !track) track = GROW_TRACK;
  // A v2 fact sheet decides the track: a run's "Account to grow" that rates Hot or Warm
  // becomes a normal lead, and one that rates Park is parked. Without facts the track
  // given wins, as before.
  if (side === "client" && scored && track === GROW_TRACK && tier !== "Grow") track = "";
  if (side === "client" && track === GROW_TRACK) tier = "Grow";

  // Park gets nothing: no email, no DM, no ping. Not for a lead a
  // person added by hand (their call). Old-style leads: score 0-3, as before.
  const parked =
    side === "client" &&
    !byHand &&
    (status === "New" || status === "MQL") &&
    track !== GROW_TRACK &&
    (tier === "Park" || (!scored && fit + signal <= PARK_MAX_SCORE));
  if (parked) {
    status = "Parked";
    tier = "Park";
  }

  const [lead] = await db
    .insert(schema.leads)
    .values({
      ...rest,
      side,
      name,
      company,
      email,
      fit,
      signal,
      score: fit + signal,
      tier,
      track,
      domain: rest.domain || (facts?.service ? domainForService(facts.service) : ""),
      ...(scored
        ? {
            fitPoints: scored.fitPoints,
            intentPoints: scored.intentPoints,
            scoreWhy: scored.why,
            facts: factsRecord(facts!, scored),
            scoreVersion: SCORE_VERSION,
          }
        : {}),
      status,
      dedupeKey,
      addedBy: input.addedBy ?? (actor.includes("@") ? "manual" : actor),
      // A person who adds a lead owns it; Claude's and the post check's leads start with no owner.
      ownerUserId: input.ownerUserId ?? (await userIdByEmail(actor)),
    })
    .returning();

  const why = scored ? ` ${scored.why}` : "";
  await db.insert(schema.leadEvents).values({
    leadId: lead.id,
    type: "created",
    toStatus: status,
    body: (parked
      ? `Added and parked: ${parkNote || (scored ? `${scored.why}` : `scored ${fit + signal} (0-${PARK_MAX_SCORE} get no email or DM)`)} Re-rate it in Leads → Rejected to move it forward.`
      : `Added.${why}${input.aiSummary ? ` ${input.aiSummary}` : ""}`
    ).slice(0, 2000),
    actor,
  });

  // Accounts to grow have no ask yet, and parked leads get nothing, so no Slack ping.
  if (opts.notify !== false && lead.track !== GROW_TRACK && !parked) await notifyNewLead(lead);
  return { status: "created", lead };
}

/**
 * After a person re-rates a client lead: the grid
 * gives the tier, and the lead moves with it. Park parks a New or MQL lead;
 * Hot or Warm brings a parked one back to New (the GTM engine then drafts its
 * message); Grow moves it to Accounts to grow. Returns the new tier.
 */
export async function moveByScore(
  lead: Pick<Lead, "id" | "side" | "status" | "track">,
  fit: number,
  signal: number,
  actor: string,
): Promise<Tier | ""> {
  if (lead.side !== "client") return "";
  const db = await getDb();
  const tier: Tier = tierFromScores(fit, signal);
  const code = `${["D", "C", "B", "A"][fit]}${4 - signal}`;
  if (tier === "Grow" && lead.track !== GROW_TRACK) {
    await db.update(schema.leads).set({ track: GROW_TRACK, tier }).where(eq(schema.leads.id, lead.id));
    await addLeadNote(lead.id, `Re-rated to ${code} Grow: moved to Accounts to grow (no pitch yet).`, actor);
    if (lead.status === "Parked") await setLeadStatus(lead.id, "New", actor, `Re-rated to ${code} Grow.`);
    return tier;
  }
  const patch: Partial<NewLead> = { tier };
  // A Hot or Warm account to grow is a lead now; a parked one shows with the other parked leads.
  if (lead.track === GROW_TRACK) patch.track = "";
  await db.update(schema.leads).set(patch).where(eq(schema.leads.id, lead.id));
  if (lead.status === "Parked" && (tier === "Hot" || tier === "Warm" || tier === "Grow")) {
    await setLeadStatus(lead.id, "New", actor, `Re-rated to ${code} ${tier}: back in Leads. The GTM engine drafts its message within the hour.`);
  } else if ((lead.status === "New" || lead.status === "MQL") && tier === "Park") {
    await setLeadStatus(lead.id, "Parked", actor, `Re-rated to ${code} Park: parked (no email or DM).`);
  }
  return tier;
}

/** The LeadFacts part of a stored fact sheet (leads.facts), or null for a lead v2 never scored. */
export function storedFacts(lead: Pick<Lead, "facts">): LeadFacts | null {
  const f = lead.facts as Partial<LeadFacts> | null | undefined;
  if (!f || typeof f !== "object" || typeof f.askType !== "string") return null;
  return {
    service: String(f.service ?? ""),
    serviceAsked: String(f.serviceAsked ?? ""),
    buyer: (f.buyer ?? "unknown") as LeadFacts["buyer"],
    posterRole: (f.posterRole ?? "unknown") as LeadFacts["posterRole"],
    dealShape: String(f.dealShape ?? "unknown"),
    askType: f.askType as LeadFacts["askType"],
    budget: typeof f.budget === "number" ? f.budget : null,
    budgetQuote: String(f.budgetQuote ?? ""),
    scopeQuote: String(f.scopeQuote ?? ""),
    deadlineQuote: String(f.deadlineQuote ?? ""),
    repeatQuote: String(f.repeatQuote ?? ""),
    payEvidenceQuote: String(f.payEvidenceQuote ?? ""),
    stackedQuote: String(f.stackedQuote ?? ""),
    replies: typeof f.replies === "number" ? f.replies : null,
    redFlags: Array.isArray(f.redFlags) ? (f.redFlags as LeadFacts["redFlags"]) : [],
    inMarket: (f.inMarket ?? "unclear") as LeadFacts["inMarket"],
  };
}

const OPEN_STATUSES = ["New", "MQL", "Parked"];

/**
 * Score an existing client lead from a fact sheet with the v2 rulebook, save
 * the result, and move it the way addLead would have: Reject → Lost (and its
 * post to Rejected posts), Park → Parked, Grow → Accounts to grow, Hot or Warm →
 * out of Parked. Leads already contacted keep their status. `reopenLost` lets a
 * wrongly lost lead come back when it now rates Hot, Warm or Grow. Returns
 * the result and what moved.
 */
export async function applyScore(
  lead: Lead,
  facts: LeadFacts,
  opts: { actor: string; stacked?: boolean; reopenLost?: boolean; dryRun?: boolean },
): Promise<{ score: ScoreResult; move: string }> {
  const postedAt = lead.signalDate ? istDateTime(lead.signalDate, "09:00") : lead.createdAt;
  const stacked = opts.stacked ?? (await hasRecentSibling({ company: lead.company, profileLink: lead.profileLink, dedupeKey: lead.dedupeKey }));
  const r = scoreFacts(facts, { text: [lead.signalText, lead.notes].filter(Boolean).join("\n"), postedAt, stacked });
  const byHand = lead.addedBy === "manual";
  const open = OPEN_STATUSES.includes(lead.status);
  let move = "";
  let status = lead.status;
  let track = lead.track;
  if (r.tier === "Reject") {
    if (open && !byHand) {
      status = "Lost";
      move = `→ Lost (${r.rejectReason})`;
    }
  } else if (r.tier === "Park") {
    if ((lead.status === "New" || lead.status === "MQL") && !byHand) {
      status = "Parked";
      move = "→ Parked";
    }
    if (track === GROW_TRACK && open) track = "";
  } else if (r.tier === "Grow") {
    if (open && track !== GROW_TRACK) {
      track = GROW_TRACK;
      move = "→ Accounts to grow";
    }
    if (lead.status === "Parked") status = "New";
    if (lead.status === "Lost" && opts.reopenLost) {
      status = "New";
      track = GROW_TRACK;
      move = "Lost → Accounts to grow";
    }
  } else {
    if (lead.status === "Parked") {
      status = "New";
      move = "Parked → New";
    }
    if (lead.status === "Lost" && opts.reopenLost) {
      status = "New";
      move = "Lost → New";
    }
    if (track === GROW_TRACK && open) {
      track = "";
      move = move || "Accounts to grow → Leads";
    }
  }
  if (opts.dryRun) return { score: r, move };

  const db = await getDb();
  const tier = r.tier === "Reject" ? "" : status === "Parked" ? "Park" : r.tier;
  await db
    .update(schema.leads)
    .set({
      fit: r.fit,
      signal: r.signal,
      score: r.fit + r.signal,
      tier,
      track,
      fitPoints: r.fitPoints,
      intentPoints: r.intentPoints,
      scoreWhy: r.why,
      facts: factsRecord(facts, r),
      scoreVersion: SCORE_VERSION,
    })
    .where(eq(schema.leads.id, lead.id));
  await addLeadNote(lead.id, `Scored with the v2 rules: ${r.why}${move ? ` (${move.replace(/^→ /, "moved to ")})` : ""}`.slice(0, 1000), opts.actor);
  if (status !== lead.status) await setLeadStatus(lead.id, status, opts.actor, r.tier === "Reject" ? `Rejected by the v2 rules: ${r.rejectReason}` : `v2 rules: ${r.why}`);
  if (r.tier === "Reject") {
    await db
      .update(schema.signals)
      .set({ status: "rejected", verdict: `Rejected by the v2 rules: ${r.rejectReason}`.slice(0, 1000), processedAt: new Date() })
      .where(eq(schema.signals.leadId, lead.id));
  }
  return { score: r, move };
}

/** Change a lead's status, keeping the timeline and won/contacted dates right. */
export async function setLeadStatus(leadId: number, status: string, actor: string, note = ""): Promise<Lead | null> {
  try {
    const db = await getDb();
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    if (!lead) return null;
    const side = lead.side as Side;
    if (!statusesFor(side).includes(status) || status === lead.status) return lead;

    const today = todayIST();
    const patch: Partial<NewLead> = { status };
    if (status === "Contacted" && !lead.contactedOn) patch.contactedOn = today;
    if (isWon(side, status) && !lead.wonOn) patch.wonOn = today;

    // Whoever moves an unowned lead on takes it.
    if (!lead.ownerUserId) {
      const me = await userIdByEmail(actor);
      if (me) patch.ownerUserId = me;
    }
    const [updated] = await db.update(schema.leads).set(patch).where(eq(schema.leads.id, leadId)).returning();
    await db.insert(schema.leadEvents).values({
      leadId,
      type: "status",
      fromStatus: lead.status,
      toStatus: status,
      body: note,
      actor,
    });
    if (status === "Replied") await notifyLeadUpdate(updated, "reply");
    if (status === "Call booked" || status === "Call done") await notifyLeadUpdate(updated, "call");
    return updated;
  } catch (error) {
    console.error("setLeadStatus database error:", error);
    return null;
  }
}

/** Give an unowned lead to the person who just acted on it (Claude and the engine never own leads). */
export async function claimLead(leadId: number, actor: string): Promise<void> {
  try {
    const me = await userIdByEmail(actor);
    if (!me) return;
    const db = await getDb();
    await db
      .update(schema.leads)
      .set({ ownerUserId: me })
      .where(and(eq(schema.leads.id, leadId), isNull(schema.leads.ownerUserId)));
  } catch (error) {
    console.error("claimLead database error:", error);
  }
}

/** Set (or clear) who is handling a lead, on the timeline. */
export async function setLeadOwner(leadId: number, ownerUserId: number | null, actor: string): Promise<Lead | null> {
  try {
    const db = await getDb();
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    if (!lead) return null;
    if ((lead.ownerUserId ?? null) === ownerUserId) return lead;
    let who = "";
    if (ownerUserId !== null) {
      const u = await db.query.users.findFirst({ where: eq(schema.users.id, ownerUserId) });
      if (!u || !u.active) return lead;
      who = firstOf(u.name, u.email);
    }
    const [updated] = await db.update(schema.leads).set({ ownerUserId }).where(eq(schema.leads.id, leadId)).returning();
    await db.insert(schema.leadEvents).values({ leadId, type: "owner", body: who ? `Owner: ${who}.` : "No owner.", actor });
    return updated;
  } catch (error) {
    console.error("setLeadOwner database error:", error);
    return null;
  }
}

export async function addLeadNote(leadId: number, body: string, actor: string): Promise<void> {
  try {
    const db = await getDb();
    await db.insert(schema.leadEvents).values({ leadId, type: "note", body, actor });
  } catch (error) {
    console.error("addLeadNote database error:", error);
  }
}

/** Leads by id, in one query (for Outbox joins and the like). */
export async function leadsByIds(ids: number[]): Promise<Map<number, Lead>> {
  if (!ids.length) return new Map();
  try {
    const db = await getDb();
    const rows = await db.select().from(schema.leads).where(inArray(schema.leads.id, ids));
    return new Map(rows.map((r) => [r.id, r]));
  } catch (error) {
    console.error("leadsByIds database error:", error);
    return new Map();
  }
}
