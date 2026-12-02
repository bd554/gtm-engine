/**
 * GTM Engine database schema.
 *
 * Leads on two sides (customers and a second side, such as partners), the
 * Outbox, the never-pitch-twice list, content and metrics, channels, a daily
 * activity log, tool usage, the playbook and the daily brief, plus logins and
 * roles, raw listener signals, a lead timeline, screenshots, the video library
 * and the founder network.
 *
 * Conventions:
 * - ids are integer identity columns (short URLs like /clients/42);
 * - calendar dates are `date` columns read as "YYYY-MM-DD" strings (in the team's time zone, business.market.timezone);
 * - moments are `timestamptz`;
 * - allowed values for text columns live in src/lib/vocab.ts.
 */
import {
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType() {
    return "bytea";
  },
  fromDriver(value) {
    return Buffer.from(value as Uint8Array);
  },
});

const id = () => integer("id").primaryKey().generatedAlwaysAsIdentity();
const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/* ------------------------------------------------------------------ */
/* People, logins, roles                                               */
/* ------------------------------------------------------------------ */

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    name: text("name").notNull().default(""),
    /** "admin" | "member" (see src/lib/rbac.ts) */
    role: text("role").notNull().default("member"),
    active: boolean("active").notNull().default(true),
    /**
     * Outreach emails this person sends go from this address (everyone sends
     * from their own address on the sending domain). "" = the default sender
     * (OUTREACH_FROM).
     */
    sendFrom: text("send_from").notNull().default(""),
    /** The line under their name in an email sign-off, e.g. "Founder". "" = business.sender.title. */
    title: text("title").notNull().default(""),
    /** Their own booking link (any scheduling page), used in place of the default one in emails they send. */
    bookingUrl: text("booking_url").notNull().default(""),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email)],
);

/**
 * One-time sign-ins: a link and a 6-digit code sent in one email (src/lib/auth.ts).
 * Only hashes are stored: SHA-256 of the link token, SHA-256 of the asking
 * browser's nonce cookie, and an HMAC of the code keyed by that nonce.
 */
export const loginTokens = pgTable(
  "login_tokens",
  {
    id: id(),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** Link or code used (either one ends the sign-in). */
    usedAt: timestamp("used_at", { withTimezone: true }),
    /** HMAC-SHA256 of the 6-digit code, keyed by the asking browser's nonce. */
    codeHash: text("code_hash"),
    /** Code tries so far (right or wrong); the code stops working at 5. */
    codeAttempts: integer("code_attempts").notNull().default(0),
    /** SHA-256 of the nonce cookie set in the browser that asked for the sign-in. */
    nonceHash: text("nonce_hash"),
    /** "Continue" clicked on the link (in any browser): the asking browser may now sign itself in. */
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    /** The asking browser started its session (after the code, or after the link was approved). */
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    /** User agent of the asking browser, so the link page can say which device it signs in. */
    requestUserAgent: text("request_user_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("login_tokens_hash_uq").on(t.tokenHash),
    index("login_tokens_email_idx").on(t.email),
    index("login_tokens_nonce_idx").on(t.nonceHash),
  ],
);

/** Browser sessions (only the SHA-256 of the cookie value is stored). */
export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    tokenHash: text("token_hash").notNull(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    userAgent: text("user_agent"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sessions_hash_uq").on(t.tokenHash)],
);

/** Key/value settings editable in the app (limits, toggles, member permissions). */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedBy: text("updated_by"),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------------ */
/* Outbound: leads, timeline, outbox, never-pitch-twice                */
/* ------------------------------------------------------------------ */

/**
 * Leads on both sides in one table (`side`: "client" = customers, "freelancer"
 * = the second side, e.g. partners). Client-only: company, website, role,
 * signalType, wonOn = won. Second-side-only: skill, stack, agency, agencyQuote,
 * portfolio, profileLink, wonOn = onboarded. `signal` is "Signal (0-3)" for
 * customers and "Quality (0-3)" for the second side.
 */
export const leads = pgTable(
  "leads",
  {
    id: id(),
    /** "client" | "freelancer" */
    side: text("side").notNull(),
    /** Person's name (client contact, or the freelancer) */
    name: text("name").notNull().default(""),
    /** The team's own name for the lead, for tracking ("Lead 1", "Pune clinic"). Shown instead of the name; emails still use `name`. */
    label: text("label").notNull().default(""),
    company: text("company").notNull().default(""),
    role: text("role").notNull().default(""),
    website: text("website").notNull().default(""),
    city: text("city").notNull().default(""),
    /** One of DOMAINS (the service groups in the business config). */
    domain: text("domain").notNull().default(""),
    stack: text("stack").notNull().default(""),
    agency: text("agency").notNull().default(""),
    agencyQuote: integer("agency_quote"),
    portfolio: text("portfolio").notNull().default(""),
    profileLink: text("profile_link").notNull().default(""),
    /** A Channels name, e.g. "SnitchFeed", "TheirStack", "Referral" */
    source: text("source").notNull().default(""),
    signalType: text("signal_type").notNull().default(""),
    signalDate: date("signal_date", { mode: "string" }),
    /** Signal link (clients) / Evidence link (freelancers) */
    signalLink: text("signal_link").notNull().default(""),
    /** The post or evidence text, as found */
    signalText: text("signal_text").notNull().default(""),
    fit: integer("fit").notNull().default(0),
    signal: integer("signal").notNull().default(0),
    /** fit + signal, 0-6 */
    score: integer("score").notNull().default(0),
    /**
     * The scoring rulebook's tier (src/lib/score.ts): "Hot" | "Warm" | "Grow" | "Park" | "" (not scored from facts).
     * fit (0-3) is then the Fit grade (A=3 … D=0) and signal (0-3) the Intent level (1=3 … 4=0).
     */
    tier: text("tier").notNull().default(""),
    /** Fit and Intent points, 0-100 each (v2), for sorting inside a tier. */
    fitPoints: integer("fit_points").notNull().default(0),
    intentPoints: integer("intent_points").notNull().default(0),
    /** One line on why it got its tier: "A1 Hot: Payroll (core service), growing company, …". */
    scoreWhy: text("score_why").notNull().default(""),
    /** The fact sheet the score came from, with its parts. */
    facts: jsonb("facts").$type<Record<string, unknown>>(),
    /** "v2" when scored by the v2 rulebook. */
    scoreVersion: text("score_version").notNull().default(""),
    email: text("email").notNull().default(""),
    emailSource: text("email_source").notNull().default(""),
    emailStatus: text("email_status").notNull().default("None"),
    /** Outreach channel (client "Channel" / freelancer "Channel used") */
    channel: text("channel").notNull().default(""),
    status: text("status").notNull(),
    contactedOn: date("contacted_on", { mode: "string" }),
    nextStep: text("next_step").notNull().default(""),
    nextDate: date("next_date", { mode: "string" }),
    /** Client: started on. Freelancer: onboarded on. */
    wonOn: date("won_on", { mode: "string" }),
    notes: text("notes").notNull().default(""),
    /** Claude's curation note: why this is a lead, and the angle to take */
    aiSummary: text("ai_summary").notNull().default(""),
    /** A Pain Points "Lead type", e.g. "Burned before" */
    painPoint: text("pain_point").notNull().default(""),
    /** "playful" | "straight" | "" */
    tone: text("tone").notNull().default(""),
    /** A public reply (comment or DM) to the lead's post, drafted by Claude for a teammate to post by hand. "" = none yet */
    replyDraft: text("reply_draft").notNull().default(""),
    /** Stable key used to drop duplicates (signal link, email or company) */
    dedupeKey: text("dedupe_key").notNull(),
    /** "claude" | "manual" | "listener:snitchfeed" | "import" ... */
    addedBy: text("added_by").notNull().default("manual"),
    /**
     * "" = a lead (they asked, or are hiring now). "Account to grow" = a
     * high-fit business with no ask yet, worth a slower, relationship-first
     * sequence. Shown in its own Leads tab.
     */
    track: text("track").notNull().default(""),
    /** For accounts to grow: how often they'd need work. "" | REPEAT_POTENTIAL */
    repeatPotential: text("repeat_potential").notNull().default(""),
    /** Who on the team is handling this lead (null = nobody yet). Set by hand, or claimed by the first person who acts on it. */
    ownerUserId: integer("owner_user_id").references(() => users.id, { onDelete: "set null" }),
    archived: boolean("archived").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("leads_dedupe_uq").on(t.dedupeKey),
    index("leads_side_status_idx").on(t.side, t.status),
    index("leads_created_idx").on(t.createdAt),
    index("leads_email_idx").on(t.email),
    index("leads_next_date_idx").on(t.nextDate),
    index("leads_owner_idx").on(t.ownerUserId),
    index("leads_track_idx").on(t.track),
  ],
);

/** Lead timeline: every status change, note, email and reply. */
export const leadEvents = pgTable(
  "lead_events",
  {
    id: id(),
    leadId: integer("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    /** "created" | "status" | "note" | "email_sent" | "reply" | "call" | "edit" */
    type: text("type").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    body: text("body").notNull().default(""),
    /** user email, "claude" or "system" */
    actor: text("actor").notNull().default("system"),
    createdAt: createdAt(),
  },
  (t) => [index("lead_events_lead_idx").on(t.leadId, t.createdAt)],
);

/** Outbox: drafted emails waiting for a teammate's Send click. */
export const outbox = pgTable(
  "outbox",
  {
    id: id(),
    leadId: integer("lead_id").references(() => leads.id, { onDelete: "set null" }),
    side: text("side").notNull(),
    name: text("name").notNull().default(""),
    company: text("company").notNull().default(""),
    toEmail: text("to_email").notNull(),
    emailStatus: text("email_status").notNull().default("Unverified"),
    /** OUTBOX_TYPES: "First email" | "Follow-up 1" | "Follow-up 2" | "Reply" */
    type: text("type").notNull().default("First email"),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    /** OUTBOX_STATUSES: Drafted, Sent, Skipped, Bounced, Replied, Opted out */
    status: text("status").notNull().default("Drafted"),
    draftedOn: date("drafted_on", { mode: "string" }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    resendId: text("resend_id"),
    /** Opens reported by Resend (once open tracking is set up for your sending domain). iPhone Mail can open on its own, so it's a rough signal. */
    openCount: integer("open_count").notNull().default(0),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }),
    approvedBy: text("approved_by"),
    /**
     * Sending from Gmail: "Open in Gmail" claims the lead and
     * records who opened the draft there and when; "I sent it" then marks it Sent.
     * A draft opened but not marked sent shows "Opened in Gmail" in the list.
     */
    gmailOpenedAt: timestamp("gmail_opened_at", { withTimezone: true }),
    gmailOpenedBy: text("gmail_opened_by"),
    /** With Connect Gmail: the draft written into the opener's Gmail, and its thread (the hourly sync looks for a sent message in it). */
    gmailDraftId: text("gmail_draft_id"),
    gmailThreadId: text("gmail_thread_id"),
    /** How a Sent email went out: "gmail" (sent by hand from Gmail) or "resend". "" = unknown (treated as Resend). */
    sentVia: text("sent_via").notNull().default(""),
    error: text("error"),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("outbox_status_idx").on(t.status, t.draftedOn),
    index("outbox_to_idx").on(t.toEmail),
    index("outbox_resend_idx").on(t.resendId),
  ],
);

/** Everyone we have reached out to, on any channel. */
export const contacted = pgTable(
  "contacted",
  {
    id: id(),
    side: text("side").notNull(),
    company: text("company").notNull().default(""),
    website: text("website").notNull().default(""),
    person: text("person").notNull().default(""),
    email: text("email").notNull().default(""),
    contactedOn: date("contacted_on", { mode: "string" }).notNull(),
    /** CONTACT_CHANNELS */
    channel: text("channel").notNull().default(""),
    /** CONTACT_OUTCOMES */
    outcome: text("outcome").notNull().default("No reply"),
    notes: text("notes").notNull().default(""),
    leadId: integer("lead_id").references(() => leads.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("contacted_email_idx").on(t.email),
    index("contacted_company_idx").on(t.company),
  ],
);

/** Never email again: opted out, bounced, complained or added by hand. */
export const suppression = pgTable(
  "suppression",
  {
    id: id(),
    /** "email" | "domain" | "company" */
    kind: text("kind").notNull(),
    /** Normalised: lower-case email, bare domain, or lower-case company */
    value: text("value").notNull(),
    /** "Not interested" | "Bounced" | "Opted out" | "Complaint" | "Manual" */
    reason: text("reason").notNull(),
    note: text("note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("suppression_kind_value_uq").on(t.kind, t.value)],
);

/**
 * Raw listener hits (SnitchFeed, F5Bot, AyeWatch...) before Claude curates them.
 * A signal becomes a lead, or is rejected with a reason.
 */
export const signals = pgTable(
  "signals",
  {
    id: id(),
    /** "snitchfeed" | "f5bot" | "ayewatch" | "google-alerts" | "manual" | "other" */
    source: text("source").notNull(),
    /** "linkedin" | "reddit" | "x" | "hn" | "web" | "other" */
    platform: text("platform").notNull().default("other"),
    externalId: text("external_id").notNull(),
    url: text("url").notNull().default(""),
    author: text("author").notNull().default(""),
    authorUrl: text("author_url").notNull().default(""),
    title: text("title").notNull().default(""),
    text: text("text").notNull().default(""),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    /** The listener / alert / query that found it */
    query: text("query").notNull().default(""),
    /** Source's own relevance score (SnitchFeed fit score 0-1), if any */
    sourceScore: real("source_score"),
    raw: jsonb("raw").$type<unknown>(),
    /** "new" | "lead" | "rejected" | "duplicate" | "error" */
    status: text("status").notNull().default("new"),
    /** Claude's (or a person's) reason for the decision */
    verdict: text("verdict").notNull().default(""),
    leadId: integer("lead_id").references(() => leads.id, { onDelete: "set null" }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("signals_source_ext_uq").on(t.source, t.externalId),
    index("signals_status_idx").on(t.status, t.createdAt),
  ],
);

/** Lead channels and their plan of action. */
export const channels = pgTable(
  "channels",
  {
    id: id(),
    name: text("name").notNull(),
    how: text("how").notNull().default(""),
    /** "Inbound" | "Outbound" */
    direction: text("direction").notNull().default("Outbound"),
    /** a side label (business.sides) or "Both" */
    side: text("side").notNull().default("Both"),
    /** "High" | "Medium" | "Low" */
    leadQuality: text("lead_quality").notNull().default("Medium"),
    /** "Active" | "Idle" | "Not started" | "Stopped" */
    status: text("status").notNull().default("Not started"),
    weeklyTarget: integer("weekly_target"),
    planOfAction: text("plan_of_action").notNull().default(""),
    /**
     * "source": brings leads (counted by lead source). "email": finds work
     * emails for leads we already have (Apollo, Hunter, Lusha, Prospeo), so it's
     * counted by lookups from tool_usage instead.
     */
    kind: text("kind").notNull().default("source"),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Who last edited it (a teammate's email). */
    updatedBy: text("updated_by").notNull().default(""),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("channels_name_uq").on(t.name)],
);

/** Manual outreach counts per day, e.g. LinkedIn DMs by hand. */
export const activityLog = pgTable(
  "activity_log",
  {
    id: id(),
    date: date("date", { mode: "string" }).notNull(),
    side: text("side").notNull(),
    channel: text("channel").notNull(),
    reachedOut: integer("reached_out").notNull().default(0),
    replies: integer("replies").notNull().default(0),
    callsBooked: integer("calls_booked").notNull().default(0),
    notes: text("notes").notNull().default(""),
    createdBy: text("created_by").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("activity_log_date_idx").on(t.date)],
);

/** Credits spent per day per tool. Limits live in settings. */
export const toolUsage = pgTable(
  "tool_usage",
  {
    id: id(),
    date: date("date", { mode: "string" }).notNull(),
    /** "crustdata" | "apollo" | "hunter" | "hunter_verify" | "prospeo" | "lusha" | "theirstack" | "snitchfeed" | "anthropic" ... */
    tool: text("tool").notNull(),
    used: real("used").notNull().default(0),
    /** Balance after, when the tool reports one (Crustdata) */
    balanceAfter: real("balance_after"),
    notes: text("notes").notNull().default(""),
    createdBy: text("created_by").notNull().default("claude"),
    createdAt: createdAt(),
  },
  (t) => [index("tool_usage_date_idx").on(t.date, t.tool)],
);

/** Pain Points / playbook rows. */
export const playbook = pgTable("playbook", {
  id: id(),
  /** "lead_type" | "rule" | "how_it_works" | "close" */
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  /** a side label (business.sides) or "Both" | "" */
  side: text("side").notNull().default(""),
  howToSpot: text("how_to_spot").notNull().default(""),
  theirPain: text("their_pain").notNull().default(""),
  answer: text("answer").notNull().default(""),
  howToSay: text("how_to_say").notNull().default(""),
  personalise: text("personalise").notNull().default(""),
  /** Free text for rule / how_it_works / close rows */
  body: text("body").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------------ */
/* Inbound: accounts, content plan, metrics, screenshots               */
/* ------------------------------------------------------------------ */

export const socialAccounts = pgTable("social_accounts", {
  id: id(),
  /** "linkedin" | "instagram" | "x" */
  platform: text("platform").notNull(),
  /** "company" or a teammate's first name in lower case ("sam") */
  owner: text("owner").notNull(),
  label: text("label").notNull(),
  handle: text("handle").notNull().default(""),
  url: text("url").notNull().default(""),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
});

/**
 * Tokens the server keeps fresh itself: Instagram's long-lived tokens are
 * refreshed weekly, so the new value lives here, not in the environment.
 * Never shown in the app or returned by any API.
 */
export const secrets = pgTable("secrets", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: updatedAt(),
});

/** Planned and published posts. Posting stays manual. */
export const posts = pgTable(
  "posts",
  {
    id: id(),
    /** Null for an idea that isn't on the calendar yet (the ideas notepad). */
    accountId: integer("account_id").references(() => socialAccounts.id, { onDelete: "cascade" }),
    /** POST_TYPES (Lists tab) */
    postType: text("post_type").notNull().default(""),
    /** "Idea or hook" */
    hook: text("hook").notNull(),
    /** Draft caption, script or post text */
    body: text("body").notNull().default(""),
    /** POST_STATUSES: Idea, Scripted, Shot, Edited, Scheduled, Posted */
    status: text("status").notNull().default("Idea"),
    /** FORMATS: Text, Image, Carousel, Reel, Video, Poll */
    format: text("format").notNull().default(""),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    link: text("link").notNull().default(""),
    notes: text("notes").notNull().default(""),
    ownerUserId: integer("owner_user_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: text("created_by").notNull().default(""),
    updatedBy: text("updated_by").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("posts_account_idx").on(t.accountId),
    index("posts_scheduled_idx").on(t.scheduledFor),
    index("posts_posted_idx").on(t.postedAt),
  ],
);

/**
 * Point-in-time numbers for a post. Several
 * snapshots per post are allowed; the latest is the one shown.
 */
export const postMetrics = pgTable(
  "post_metrics",
  {
    id: id(),
    postId: integer("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
    impressions: integer("impressions"),
    reach: integer("reach"),
    avgWatchSec: real("avg_watch_sec"),
    reactions: integer("reactions"),
    comments: integer("comments"),
    shares: integer("shares"),
    saves: integer("saves"),
    profileVisits: integer("profile_visits"),
    follows: integer("follows"),
    dms: integer("dms"),
    websiteClicks: integer("website_clicks"),
    clientLeads: integer("client_leads"),
    freelancerSignups: integer("freelancer_signups"),
    /** "manual" | "screenshot" | "api" */
    source: text("source").notNull().default("manual"),
    screenshotId: integer("screenshot_id"),
    notes: text("notes").notNull().default(""),
    createdBy: text("created_by").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("post_metrics_post_idx").on(t.postId, t.takenAt)],
);

/** Weekly account numbers. */
export const accountSnapshots = pgTable(
  "account_snapshots",
  {
    id: id(),
    accountId: integer("account_id")
      .notNull()
      .references(() => socialAccounts.id, { onDelete: "cascade" }),
    weekStarting: date("week_starting", { mode: "string" }).notNull(),
    followers: integer("followers"),
    profileViews: integer("profile_views"),
    searchAppearances: integer("search_appearances"),
    impressionsWeek: integer("impressions_week"),
    source: text("source").notNull().default("manual"),
    screenshotId: integer("screenshot_id"),
    notes: text("notes").notNull().default(""),
    createdBy: text("created_by").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("account_snapshots_idx").on(t.accountId, t.weekStarting)],
);

/**
 * Uploaded analytics screenshots. Images are resized in the browser and stored
 * in Postgres (private, no extra storage service needed). Claude reads the
 * numbers into `extracted`, and a person confirms before they are saved.
 */
export const screenshots = pgTable(
  "screenshots",
  {
    id: id(),
    filename: text("filename").notNull().default(""),
    mime: text("mime").notNull(),
    bytes: integer("bytes").notNull(),
    data: bytea("data").notNull(),
    /** "post" | "account" */
    kind: text("kind").notNull().default("post"),
    /** SHA-256 of the uploaded image, so the same screenshot isn't filed twice (weekly review) */
    contentHash: text("content_hash"),
    postId: integer("post_id").references(() => posts.id, { onDelete: "set null" }),
    accountId: integer("account_id").references(() => socialAccounts.id, { onDelete: "set null" }),
    extracted: jsonb("extracted").$type<Record<string, unknown>>(),
    /** "none" | "done" | "failed" | "skipped" */
    extractionStatus: text("extraction_status").notNull().default("none"),
    extractionError: text("extraction_error"),
    uploadedBy: text("uploaded_by").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("screenshots_post_idx").on(t.postId), index("screenshots_hash_idx").on(t.contentHash)],
);

/* ------------------------------------------------------------------ */
/* Daily brief, video library, founder network                         */
/* ------------------------------------------------------------------ */

/** One brief per IST date. `content` follows BriefContent in src/lib/brief-types.ts. */
export const briefs = pgTable(
  "briefs",
  {
    id: id(),
    date: date("date", { mode: "string" }).notNull(),
    content: jsonb("content").$type<unknown>().notNull(),
    /** One-paragraph summary shown in the archive list */
    summary: text("summary").notNull().default(""),
    createdBy: text("created_by").notNull().default("claude"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("briefs_date_uq").on(t.date)],
);

/** YouTube recommendations, accumulated across briefs. */
export const videos = pgTable(
  "videos",
  {
    id: id(),
    url: text("url").notNull(),
    title: text("title").notNull(),
    channelName: text("channel_name").notNull().default(""),
    durationMin: integer("duration_min"),
    /** Why it was recommended */
    why: text("why").notNull().default(""),
    /** e.g. "Product", "Marketing", "Sales", "Fundraising", "Founder" */
    topic: text("topic").notNull().default(""),
    briefDate: date("brief_date", { mode: "string" }),
    /** "new" | "saved" | "watched" | "skipped" */
    status: text("status").notNull().default("new"),
    notes: text("notes").notNull().default(""),
    /** Who last changed its status or notes (a teammate's email). */
    updatedBy: text("updated_by").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("videos_url_uq").on(t.url)],
);

/** Founders to connect with (10 a day in the brief). Connecting stays manual. */
export const founders = pgTable(
  "founders",
  {
    id: id(),
    name: text("name").notNull(),
    company: text("company").notNull().default(""),
    role: text("role").notNull().default(""),
    linkedinUrl: text("linkedin_url").notNull().default(""),
    location: text("location").notNull().default(""),
    /** Why connect: what they're building, the common ground */
    why: text("why").notNull().default(""),
    /** A suggested connection note in the founder's voice */
    note: text("note").notNull().default(""),
    briefDate: date("brief_date", { mode: "string" }),
    /** "suggested" | "requested" | "connected" | "talked" | "skipped" */
    status: text("status").notNull().default("suggested"),
    notes: text("notes").notNull().default(""),
    dedupeKey: text("dedupe_key").notNull(),
    /** Who added them: a teammate's email, or "claude" for the morning brief. */
    addedBy: text("added_by").notNull().default(""),
    /** Who last changed their status or notes (a teammate's email). */
    updatedBy: text("updated_by").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("founders_dedupe_uq").on(t.dedupeKey)],
);

/* ------------------------------------------------------------------ */
/* Jobs                                                                */
/* ------------------------------------------------------------------ */

/** A record of every automated run (hourly listeners, brief ingest, curation). */
export const jobRuns = pgTable(
  "job_runs",
  {
    id: id(),
    /** "listeners" | "curate" | "brief" | "ingest" */
    job: text("job").notNull(),
    /** "running" | "ok" | "partial" | "failed" | "skipped" */
    status: text("status").notNull().default("running"),
    stats: jsonb("stats").$type<Record<string, unknown>>(),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("job_runs_job_idx").on(t.job, t.startedAt)],
);

export type User = typeof users.$inferSelect;
export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;
export type LeadEvent = typeof leadEvents.$inferSelect;
export type OutboxItem = typeof outbox.$inferSelect;
export type Contacted = typeof contacted.$inferSelect;
export type Suppression = typeof suppression.$inferSelect;
export type Signal = typeof signals.$inferSelect;
export type Channel = typeof channels.$inferSelect;
export type ActivityLog = typeof activityLog.$inferSelect;
export type ToolUsage = typeof toolUsage.$inferSelect;
export type PlaybookRow = typeof playbook.$inferSelect;
export type SocialAccount = typeof socialAccounts.$inferSelect;
export type Post = typeof posts.$inferSelect;
export type PostMetric = typeof postMetrics.$inferSelect;
export type AccountSnapshot = typeof accountSnapshots.$inferSelect;
export type Screenshot = typeof screenshots.$inferSelect;
export type Brief = typeof briefs.$inferSelect;
export type Video = typeof videos.$inferSelect;
export type Founder = typeof founders.$inferSelect;
export type JobRun = typeof jobRuns.$inferSelect;
