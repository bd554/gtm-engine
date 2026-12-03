/**
 * GET /api/agent/context — everything Claude's morning run needs before it
 * researches and drafts, so it doesn't add duplicates, email anyone on the
 * never-email list, pitch someone twice or go over the daily cap. Also says
 * which follow-up email (if any) each due lead needs, and what the hourly
 * listeners did in the last 24 hours. `founderNetwork` tells the
 * morning founder brief who the team connected with or skipped, so its daily
 * suggestions lean towards the kinds of people they actually connect with, and
 * who was suggested lately, so nobody is suggested twice.
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, notInArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { checkIngestKey } from "@/lib/api-auth";
import { addDays, istDateTime, istDayStart, todayIST, toYmd } from "@/lib/dates";
import { sentTodayCount } from "@/lib/outreach";
import { aiBudget, budgetMessage } from "@/lib/ai-budget";
import { creditPlan } from "@/lib/credit-plan";
import { getSetting, getSettings } from "@/lib/settings";
import { GROW_TRACK } from "@/lib/vocab";
import { claimedNotMarked } from "@/lib/nudges";
import { prospeoAccount } from "@/lib/fast-track";
import { isTracked, openStats, openTrackingSince } from "@/lib/opens";
import { pageUrl, senderPages } from "@/lib/pages";
import { AUTH_ENABLED } from "@/lib/auth";
import { business } from "@/config/business";

export const dynamic = "force-dynamic";

/**
 * Returns minimal context data for auth-disabled mode.
 * Used when DATABASE_URL is not set or AUTH_ENABLED = false.
 */
function getMinimalContext(): Record<string, unknown> {
  const today = todayIST();
  return {
    today,
    sending: {
      via: "gmail",
      pageLinks: {},
      openedInGmailNotMarked: [],
    },
    corrections: [],
    rescuedPosts: [],
    lessons: [],
    settings: {
      dailyCap: 50,
      sentToday: 0,
      remainingToday: 50,
      optOutLine: "Reply STOP to unsubscribe",
      requireOptOut: true,
      verifiedOnly: false,
      maxBouncesPerDay: 5,
      signalMaxAgeHours: 24,
      emailFinderOrder: [],
      toolDailyCaps: {},
      capsLeftToday: {},
      creditPlan: {
        tolerancePct: 0.1,
        tools: {},
        snitchfeed: { active: false, limit: 0, usedToday: 0 },
        note: "Database not available in auth-disabled mode",
      },
      claude: {
        dailyBudgetUsd: 0,
        dailyLimitUsd: 0,
        spentTodayUsd: 0,
        monthlyBudgetUsd: 0,
        spentMonthUsd: 0,
        stopped: null,
      },
    },
    toolUsage: { today: {}, last7Days: {}, thisMonth: {} },
    openLeads: [],
    growAccounts: { dailyTarget: 0, open: 0, addedToday: 0, withoutEmail: [], notContactedYet: 0 },
    reachedOutYesterday: [],
    emailOpens: {
      since: null,
      note: "Database not available",
      last7Days: {},
      last30Days: {},
      firstEmails7Days: {},
    },
    prospeo: { active: false, limit: 0, usedToday: 0 },
    team: [
      {
        name: business.sender.name,
        email: business.sender.email,
        role: "admin",
        active: true,
        sendFrom: business.sender.email,
        title: business.sender.title,
        bookingLink: business.bookingLink,
      },
    ],
    claimedNotMarked: [],
    followUpsDue: [],
    suppression: [],
    contacted: [],
    playbook: [],
    channels: [],
    channelStatus: [],
    outboxDraftsWaiting: 0,
    outboxDrafts: [],
    listeners: {
      signalsLast24h: {},
      waitingToCurate: 0,
      lastRun: null,
    },
    founderNetwork: {
      byStatus: {},
      actedOn: [],
      suggestedLast60Days: [],
    },
  };
}

/** Won (and later) stages and the two out-of-funnel ones: not "open". */
const CLOSED_STATUSES = ["Won", "Onboarded", "First deal", "Parked", "Lost"];

/**
 * The follow-up email a due lead needs, or null when it's not an email
 * follow-up (a to-do, a reply, or the last follow-up already went out).
 * Client-side leads get Follow-up 1 and 2, the other side (stored as "freelancer") only Follow-up 1.
 */
function followUpType(
  lead: { side: string; status: string; nextStep: string },
  lastEmail: { type: string } | null,
): "Follow-up 1" | "Follow-up 2" | null {
  if (!lastEmail || lead.status !== "Contacted") return null;
  const m = /^(Follow-up [12]) if no reply$/.exec(lead.nextStep);
  if (!m) return null;
  const type = m[1] as "Follow-up 1" | "Follow-up 2";
  if (type === "Follow-up 2" && lead.side === "freelancer") return null;
  return type;
}

/** [{source, status, n}] → {source: {status: n}} */
function bySourceAndStatus(rows: { source: string; status: string; n: number }[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) (out[r.source] ??= {})[r.status] = r.n;
  return out;
}

export async function GET(req: Request) {
  // In auth-disabled mode, the API is open (no login required for the webapp)
  // The ingest key is for agent authentication only - skip it when auth is disabled
  if (!AUTH_ENABLED) {
    return NextResponse.json(getMinimalContext());
  }

  const denied = checkIngestKey(req);
  if (denied) return denied;

  const db = await getDb();
  const today = todayIST();
  const s = await getSettings([
    "outreach.dailyCap",
    "outreach.optOutLine",
    "outreach.verifiedOnly",
    "outreach.requireOptOut",
    "outreach.maxBouncesPerDay",
    "outreach.sendVia",
    "listeners.maxAgeHours",
    "tools.dailyCaps",
    "tools.crustdataRunDayCap",
  ]);
  const sentToday = await sentTodayCount();

  // Credits used per tool: today, the last 7 days and this calendar month (IST dates).
  const monthStart = `${today.slice(0, 7)}-01`;
  const weekAgo = addDays(today, -6);
  const usageFrom = weekAgo < monthStart ? weekAgo : monthStart;
  const usageRows = await db
    .select({ tool: schema.toolUsage.tool, date: schema.toolUsage.date, used: sql<number>`coalesce(sum(${schema.toolUsage.used}), 0)::float` })
    .from(schema.toolUsage)
    .where(gte(schema.toolUsage.date, usageFrom))
    .groupBy(schema.toolUsage.tool, schema.toolUsage.date);
  const usage = { today: {} as Record<string, number>, last7Days: {} as Record<string, number>, thisMonth: {} as Record<string, number> };
  const add = (bucket: Record<string, number>, tool: string, n: number) => {
    bucket[tool] = Math.round(((bucket[tool] ?? 0) + n) * 10_000) / 10_000;
  };
  for (const r of usageRows) {
    const used = Number(r.used) || 0;
    if (r.date === today) add(usage.today, r.tool, used);
    if (r.date >= weekAgo) add(usage.last7Days, r.tool, used);
    if (r.date >= monthStart) add(usage.thisMonth, r.tool, used);
  }
  // Today's credit plan (src/lib/credit-plan.ts): each tool's target is the smaller
  // of its daily cap and what's left in its period ÷ the run days left; an optional
  // credit guard on the machine running Claude can block any paid call past target + tolerance. capsLeftToday is
  // what's left of today's target, so a run aims at the target, not the hard stop.
  const plan = await creditPlan(today);
  // Crustdata's cap can be set per run day (Settings → Tool limits).
  const dailyCaps = { ...(s["tools.dailyCaps"] ?? {}), ...(Number(s["tools.crustdataRunDayCap"]) > 0 ? { crustdata: Number(s["tools.crustdataRunDayCap"]) } : {}) };
  const capsLeftToday = Object.fromEntries(
    Object.entries(plan.tools)
      .filter(([tool, p]) => tool !== "anthropic" && p.target !== null)
      .map(([tool, p]) => [tool, Math.max(0, Math.round(((p.target ?? 0) - p.usedToday) * 100) / 100)]),
  );
  const claude = await aiBudget();

  const openWhere = and(eq(schema.leads.archived, false), notInArray(schema.leads.status, CLOSED_STATUSES));
  const leadCols = {
    id: schema.leads.id,
    side: schema.leads.side,
    name: schema.leads.name,
    company: schema.leads.company,
    email: schema.leads.email,
    emailStatus: schema.leads.emailStatus,
    status: schema.leads.status,
    nextStep: schema.leads.nextStep,
    nextDate: schema.leads.nextDate,
    source: schema.leads.source,
    signalLink: schema.leads.signalLink,
    score: schema.leads.score,
    /** Scoring v2: Hot / Warm / Grow / Park, the grade code's parts and why. Set by the engine's one rulebook; never re-score a lead yourself. */
    tier: schema.leads.tier,
    fit: schema.leads.fit,
    signal: schema.leads.signal,
    scoreWhy: schema.leads.scoreWhy,
    scoreVersion: schema.leads.scoreVersion,
    /** The team's own name for the lead ("" = none); use `name` in emails. */
    label: schema.leads.label,
    /** "Account to grow" (no ask yet: the relationship-first sequence) or "" (a lead) */
    track: schema.leads.track,
    /** For accounts to grow: Monthly, Occasional or One-off */
    repeatPotential: schema.leads.repeatPotential,
    /** A public reply is already drafted (shown on the lead's page and in its Slack ping): don't draft another */
    hasReplyDraft: sql<boolean>`${schema.leads.replyDraft} <> ''`,
    createdAt: schema.leads.createdAt,
  };

  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [openLeads, dueRows, suppression, contacted, playbook, channels, drafts, signals24h, [waiting], [lastRun]] = await Promise.all([
    db.select(leadCols).from(schema.leads).where(openWhere).orderBy(desc(schema.leads.updatedAt)).limit(500),
    db
      .select({ ...leadCols, contactedOn: schema.leads.contactedOn, channel: schema.leads.channel })
      .from(schema.leads)
      .where(and(openWhere, isNotNull(schema.leads.nextDate), lte(schema.leads.nextDate, today)))
      .orderBy(asc(schema.leads.nextDate))
      .limit(200),
    db.select({ kind: schema.suppression.kind, value: schema.suppression.value }).from(schema.suppression).limit(10_000),
    db
      .select({
        email: schema.contacted.email,
        company: schema.contacted.company,
        side: schema.contacted.side,
        contactedOn: schema.contacted.contactedOn,
        channel: schema.contacted.channel,
        outcome: schema.contacted.outcome,
        leadId: schema.contacted.leadId,
      })
      .from(schema.contacted)
      .where(gte(schema.contacted.contactedOn, addDays(today, -365)))
      .orderBy(desc(schema.contacted.contactedOn))
      .limit(10_000),
    db
      .select({
        kind: schema.playbook.kind,
        title: schema.playbook.title,
        side: schema.playbook.side,
        howToSpot: schema.playbook.howToSpot,
        theirPain: schema.playbook.theirPain,
        answer: schema.playbook.answer,
        howToSay: schema.playbook.howToSay,
        personalise: schema.playbook.personalise,
        body: schema.playbook.body,
      })
      .from(schema.playbook)
      .orderBy(asc(schema.playbook.sortOrder), asc(schema.playbook.id)),
    db
      .select({ name: schema.channels.name, status: schema.channels.status })
      .from(schema.channels)
      .orderBy(asc(schema.channels.sortOrder), asc(schema.channels.id)),
    db
      .select({
        id: schema.outbox.id,
        leadId: schema.outbox.leadId,
        toEmail: schema.outbox.toEmail,
        type: schema.outbox.type,
        draftedOn: schema.outbox.draftedOn,
      })
      .from(schema.outbox)
      .where(eq(schema.outbox.status, "Drafted"))
      .orderBy(desc(schema.outbox.draftedOn))
      .limit(500),
    db
      .select({ source: schema.signals.source, status: schema.signals.status, n: sql<number>`count(*)::int` })
      .from(schema.signals)
      .where(gte(schema.signals.createdAt, since24h))
      .groupBy(schema.signals.source, schema.signals.status),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.signals).where(eq(schema.signals.status, "new")),
    db
      .select({
        id: schema.jobRuns.id,
        status: schema.jobRuns.status,
        startedAt: schema.jobRuns.startedAt,
        finishedAt: schema.jobRuns.finishedAt,
        stats: schema.jobRuns.stats,
        error: schema.jobRuns.error,
      })
      .from(schema.jobRuns)
      .where(eq(schema.jobRuns.job, "listeners"))
      .orderBy(desc(schema.jobRuns.startedAt))
      .limit(1),
  ]);

  const openSince = await openTrackingSince();
  // The last email sent to each lead with a follow-up due (to reply in the same thread).
  const dueIds = dueRows.map((r) => r.id);
  const lastSent = new Map<number, { id: number; type: string; subject: string; sentOn: string | null; opened: boolean | null; openCount: number; lastOpenedOn: string | null }>();
  if (dueIds.length) {
    const sent = await db
      .select({
        id: schema.outbox.id,
        leadId: schema.outbox.leadId,
        type: schema.outbox.type,
        subject: schema.outbox.subject,
        sentAt: schema.outbox.sentAt,
        resendId: schema.outbox.resendId,
        openCount: schema.outbox.openCount,
        lastOpenedAt: schema.outbox.lastOpenedAt,
      })
      .from(schema.outbox)
      .where(and(inArray(schema.outbox.leadId, dueIds), inArray(schema.outbox.status, ["Sent", "Replied"])))
      .orderBy(desc(schema.outbox.sentAt));
    for (const r of sent) {
      if (r.leadId && !lastSent.has(r.leadId)) {
        lastSent.set(r.leadId, {
          id: r.id,
          type: r.type,
          subject: r.subject,
          sentOn: r.sentAt ? toYmd(r.sentAt) : null,
          // null = sent before open tracking was on, so we can't tell
          opened: isTracked(r, openSince) ? r.openCount > 0 : null,
          openCount: r.openCount,
          lastOpenedOn: r.lastOpenedAt ? toYmd(r.lastOpenedAt) : null,
        });
      }
    }
  }

  // The founder network: what the team did with past suggestions.
  const [networkCounts, networkActed, networkRecent] = await Promise.all([
    db.select({ status: schema.founders.status, n: sql<number>`count(*)::int` }).from(schema.founders).groupBy(schema.founders.status),
    db
      .select({
        name: schema.founders.name,
        company: schema.founders.company,
        role: schema.founders.role,
        location: schema.founders.location,
        why: schema.founders.why,
        status: schema.founders.status,
        briefDate: schema.founders.briefDate,
      })
      .from(schema.founders)
      .where(inArray(schema.founders.status, ["requested", "connected", "talked", "skipped"]))
      .orderBy(desc(schema.founders.updatedAt))
      .limit(40),
    db
      .select({ name: schema.founders.name, company: schema.founders.company, linkedinUrl: schema.founders.linkedinUrl })
      .from(schema.founders)
      .where(gte(schema.founders.createdAt, new Date(Date.now() - 60 * 24 * 60 * 60 * 1000)))
      .orderBy(desc(schema.founders.createdAt))
      .limit(300),
  ]);

  // The team's hand corrections since the last run: score,
  // domain and status changes by a person, with what the post check said at the
  // time. The daily lead run studies them and updates the post check's lessons.
  const correctionsSince = new Date(Date.now() - (istDateTime(today, "12:00").getUTCDay() === 1 ? 72 : 48) * 3_600_000);
  const E = schema.leadEvents;
  const correctionRows = await db
    .select({
      leadId: E.leadId,
      type: E.type,
      fromStatus: E.fromStatus,
      toStatus: E.toStatus,
      change: E.body,
      by: E.actor,
      at: E.createdAt,
      company: schema.leads.company,
      name: schema.leads.name,
      source: schema.leads.source,
      signalType: schema.leads.signalType,
      domain: schema.leads.domain,
      scoreNow: schema.leads.score,
      tierNow: schema.leads.tier,
      whyNow: schema.leads.scoreWhy,
      statusNow: schema.leads.status,
    })
    .from(E)
    .innerJoin(schema.leads, eq(schema.leads.id, E.leadId))
    .where(and(gte(E.createdAt, correctionsSince), sql`${E.actor} like '%@%'`, inArray(E.type, ["edit", "status"])))
    .orderBy(desc(E.createdAt))
    .limit(60);
  const corrected = correctionRows.filter((r) => r.type === "status" ? ["Lost", "Parked", "MQL", "New"].includes(r.toStatus ?? "") : /score|Fit|Signal|Domain|Side/i.test(r.change));
  const correctionIds = [...new Set(corrected.map((r) => r.leadId))];
  const checkRows = correctionIds.length
    ? await db
        .select({ leadId: schema.signals.leadId, verdict: schema.signals.verdict, text: sql<string>`left(${schema.signals.text}, 400)`, query: schema.signals.query })
        .from(schema.signals)
        .where(inArray(schema.signals.leadId, correctionIds))
    : [];
  const checkBy = new Map(checkRows.map((r) => [r.leadId, r]));
  const corrections = corrected.map((r) => ({ ...r, postCheck: checkBy.get(r.leadId) ?? null }));
  // Posts the check rejected that a teammate turned into a lead from the Rejected tab, last 7 days.
  const rescuedPosts = await db
    .select({
      leadId: schema.signals.leadId,
      source: schema.signals.source,
      query: schema.signals.query,
      text: sql<string>`left(${schema.signals.text}, 400)`,
      verdict: schema.signals.verdict,
      at: schema.signals.processedAt,
    })
    .from(schema.signals)
    .where(and(eq(schema.signals.status, "lead"), sql`${schema.signals.verdict} like '%The post check had rejected it:%'`, gte(schema.signals.processedAt, istDayStart(addDays(today, -7)))))
    .orderBy(desc(schema.signals.processedAt))
    .limit(30);
  const lessons = await getSetting("curation.lessons");
  const growTarget = await getSetting("grow.dailyTarget");
  const recentSent = await db
    .select({ sentAt: schema.outbox.sentAt, resendId: schema.outbox.resendId, openCount: schema.outbox.openCount, lastOpenedAt: schema.outbox.lastOpenedAt, type: schema.outbox.type })
    .from(schema.outbox)
    .where(and(inArray(schema.outbox.status, ["Sent", "Replied"]), gte(schema.outbox.sentAt, istDayStart(addDays(today, -30)))));
  const since = (days: number) => istDayStart(addDays(today, -days)).getTime();
  const emailOpens = {
    since: openSince ? openSince.toISOString() : null,
    note: openSince
      ? "Opens of emails sent since tracking started. A rough signal: iPhone Mail opens every email on its own and some apps block the check. A reply is the real proof."
      : "Open tracking isn't working yet: it starts once the tracking domain's DNS record (for example track.example.com) is verified in Resend and the first open comes in.",
    last7Days: openStats(recentSent.filter((r) => (r.sentAt?.getTime() ?? 0) >= since(7)), openSince),
    last30Days: openStats(recentSent, openSince),
    firstEmails7Days: openStats(recentSent.filter((r) => r.type === "First email" && (r.sentAt?.getTime() ?? 0) >= since(7)), openSince),
  };
  const team = await db
    .select({ name: schema.users.name, role: schema.users.role, active: schema.users.active, sendFrom: schema.users.sendFrom, title: schema.users.title, bookingLink: schema.users.bookingUrl })
    .from(schema.users)
    .orderBy(asc(schema.users.id));

  // Sending from Gmail: each sender's one link, and drafts opened in Gmail but not marked sent.
  const pages = await senderPages();
  const gmailOpened = await db
    .select({ id: schema.outbox.id, leadId: schema.outbox.leadId, toEmail: schema.outbox.toEmail, subject: schema.outbox.subject, type: schema.outbox.type, openedBy: schema.outbox.gmailOpenedBy, openedAt: schema.outbox.gmailOpenedAt })
    .from(schema.outbox)
    .where(and(eq(schema.outbox.status, "Drafted"), isNotNull(schema.outbox.gmailOpenedAt)))
    .orderBy(asc(schema.outbox.gmailOpenedAt))
    .limit(50);

  return NextResponse.json({
    today,
    /**
     * How emails go out: "gmail" = each teammate opens the draft in their own Gmail and presses Send there.
     * Every email has ONE link, the sender's page (post a project + book a call): write drafts with
     * pageLinks.default; the GTM engine swaps in the sending teammate's own page.
     */
    sending: {
      via: s["outreach.sendVia"] === "resend" ? "resend" : "gmail",
      pageLinks: { default: pageUrl(pages[0].slug), ...Object.fromEntries(pages.map((p) => [p.slug, pageUrl(p.slug)])) },
      /** Opened in Gmail, not marked sent. If the address shows up in Gmail Sent or replied, POST /api/agent/outbox/<id>/sent. */
      openedInGmailNotMarked: gmailOpened,
    },
    /** Hand corrections since the last run, newest first, with what the post check said (null when the lead didn't come from a post) */
    corrections,
    /** Rejected posts a teammate turned into leads in the last 7 days (the Rejected tab): each one is a lesson for the post check */
    rescuedPosts,
    /** The post check's current lessons (POST /api/agent/lessons replaces them) */
    lessons: Array.isArray(lessons) ? lessons : [],
    settings: {
      dailyCap: s["outreach.dailyCap"],
      sentToday,
      remainingToday: Math.max(0, s["outreach.dailyCap"] - sentToday),
      optOutLine: s["outreach.optOutLine"],
      requireOptOut: s["outreach.requireOptOut"],
      verifiedOnly: s["outreach.verifiedOnly"],
      maxBouncesPerDay: s["outreach.maxBouncesPerDay"],
      signalMaxAgeHours: s["listeners.maxAgeHours"],
      /** Try the paid email finders in this order (Settings → Tools). */
      emailFinderOrder: await getSetting("tools.emailFinderOrder"),
      toolDailyCaps: dailyCaps,
      capsLeftToday,
      creditPlan: {
        tolerancePct: plan.tolerancePct,
        tools: Object.fromEntries(
          Object.entries(plan.tools).map(([tool, p]) => [
            tool,
            { target: p.target, stopAt: p.stopAt, usedToday: p.usedToday, leftToday: p.leftToday, allowance: p.allowance, period: p.period, periodEnd: p.periodEnd },
          ]),
        ),
        snitchfeed: plan.snitchfeed,
        note: "Aim for each tool's target. Never make a paid call that would pass stopAt (a credit guard on your machine may block it); if a call is blocked, do the step with a smaller limit or skip it, and say so in the brief.",
      },
      claude: {
        dailyBudgetUsd: claude.dailyBudgetUsd,
        dailyLimitUsd: claude.dailyLimitUsd,
        spentTodayUsd: Math.round(claude.spentTodayUsd * 10_000) / 10_000,
        monthlyBudgetUsd: claude.budgetUsd,
        spentMonthUsd: Math.round(claude.spentUsd * 10_000) / 10_000,
        stopped: claude.over ? budgetMessage(claude) : null,
      },
    },
    toolUsage: usage,
    openLeads,
    /** Accounts to grow: the morning run adds about dailyTarget a day. */
    growAccounts: (() => {
      const grow = openLeads.filter((l) => l.track === GROW_TRACK);
      const day = (d: Date) => toYmd(d);
      return {
        dailyTarget: growTarget,
        open: grow.length,
        addedToday: grow.filter((l) => day(l.createdAt) === today).length,
        withoutEmail: grow.filter((l) => !l.email).map((l) => l.id),
        notContactedYet: grow.filter((l) => l.status === "New" || l.status === "MQL").length,
      };
    })(),
    /** Leads moved to Contacted yesterday (team time zone), by who did it: the brief's "who did what" line. */
    reachedOutYesterday: await (async () => {
      const y = addDays(today, -1);
      const E = schema.leadEvents;
      const rows = await db
        .select({ actor: E.actor, n: sql<number>`count(*)::int` })
        .from(E)
        .where(and(eq(E.toStatus, "Contacted"), gte(E.createdAt, istDayStart(y)), sql`${E.createdAt} < ${istDayStart(today).toISOString()}::timestamptz`))
        .groupBy(E.actor);
      return rows.map((r) => ({ by: r.actor, leads: r.n }));
    })(),
    /** Email open rates (only emails sent since open tracking went on count): for the brief's numbers and the weekly review. */
    emailOpens,
    /** Whether the Prospeo key is set and works (free account check): the GTM engine looks up emails for hand-added leads with it. */
    prospeo: await prospeoAccount(),
    /** The team and how each person's emails go out (name, sending address, sign-off title, booking link; "" = the default sender's). */
    team,
    /** DMs a teammate picked up 3-30 h ago and hasn't marked Done: one line each in the brief. */
    claimedNotMarked: (await claimedNotMarked()).map((c) => ({ leadId: c.leadId, name: c.name, by: c.byName, method: c.method, pickedUpAt: c.at })),
    followUpsDue: dueRows.map((r) => {
      const lastEmail = lastSent.get(r.id) ?? null;
      return { ...r, lastEmail, followUpType: followUpType(r, lastEmail) };
    }),
    suppression,
    contacted,
    playbook,
    channels: channels.map((c) => c.name),
    channelStatus: channels,
    outboxDraftsWaiting: drafts.length,
    outboxDrafts: drafts,
    listeners: {
      signalsLast24h: bySourceAndStatus(signals24h),
      waitingToCurate: waiting?.n ?? 0,
      lastRun: lastRun ?? null,
    },
    founderNetwork: {
      /** How many suggestions are in each status: suggested, requested, connected, talked, skipped */
      byStatus: Object.fromEntries(networkCounts.map((c) => [c.status, c.n])),
      /** The latest 40 the team acted on (requested, connected, talked or skipped), newest first */
      actedOn: networkActed,
      /** Everyone suggested in the last 60 days: never suggest them again */
      suggestedLast60Days: networkRecent,
    },
  });
}
