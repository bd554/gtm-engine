/**
 * App settings stored in the database (editable by admins in Settings).
 * Each key has a typed default, so a missing row never breaks anything.
 */
import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Permission } from "./rbac";
import { DEFAULT_MEMBER_PERMISSIONS } from "./rbac";

export const SETTING_DEFAULTS = {
  /** Lead emails per day, first emails and follow-ups together */
  "outreach.dailyCap": 50,
  /** Only send to addresses marked Verified */
  "outreach.verifiedOnly": true,
  /** Every email must contain the P.S. opt-out line (off by default: the List-Unsubscribe header and replies handle opt-outs) */
  "outreach.requireOptOut": false,
  /** The opt-out line the check looks for */
  "outreach.optOutLine": "If this isn't relevant, just reply 'no' and I won't email again.",
  /** Stop sending for the day after this many bounces */
  "outreach.maxBouncesPerDay": 3,
  /**
   * How lead emails go out: "gmail" = "Open in Gmail", the
   * person pastes and presses Send in their own Gmail, so emails look typed and
   * land in Primary (and Resend's no-cold-email rule is kept); "resend" = the old
   * Send button that sends from here. Resend still sends sign-in codes and alerts.
   */
  "outreach.sendVia": "gmail" as "gmail" | "resend",

  /** Slack/email alerts */
  "notify.newLead": true,
  "notify.minScore": 0,
  "notify.reply": true,
  "notify.callBooked": true,

  /** What members can do (admins tick more on the Team page). */
  "rbac.memberPermissions": DEFAULT_MEMBER_PERMISSIONS as Permission[],

  /** Hourly listener run */
  "listeners.enabled": true,
  /** Max signals Claude curates per run (keeps each run short and cheap) */
  "listeners.maxPerRun": 25,
  /** Ignore signals older than this many hours */
  "listeners.maxAgeHours": 72,

  /** Monthly limits for each tool's plan, and the day of the month the plans renew */
  "tools.planRenewDay": 21,
  "tools.limits": {
    apollo: 185,
    hunter: 50,
    prospeo: 100,
    lusha: 40,
    theirstack: 200,
    snitchfeed: 7000,
  } as Record<string, number>,
  /** Crustdata credits per week */
  "tools.crustdataWeekly": 24,
  /**
   * Crustdata runs only on these weekdays (0 Sunday ... 6 Saturday). Default: every
   * lead-run day, Monday to Saturday.
   */
  "tools.crustdataDays": [1, 2, 3, 4, 5, 6] as number[],
  /** The most Crustdata may use on one of its run days (used instead of dailyCaps.crustdata) */
  "tools.crustdataRunDayCap": 5,
  /** Hunter credits per verification */
  "tools.hunterVerifyCost": 0.5,

  /**
   * The most each lead tool may use in one day. The morning brief reads these from /api/agent/context
   * and stops a step before it would go over. Units as in TOOLS (TheirStack counts jobs).
   */
  "tools.dailyCaps": {
    crustdata: 4,
    theirstack: 10,
    apollo: 7,
    hunter: 2,
    prospeo: 4,
    lusha: 1,
  } as Record<string, number>,

  /**
   * How far a day may go past its target before the credit guard blocks the next
   * paid call, in percent.
   * Each day's target is the smaller of the daily cap and what's left in the
   * period ÷ the run days left (src/lib/credit-plan.ts).
   */
  "tools.capTolerancePct": 5,
  /** SnitchFeed's month starts on this day of the month (your plan's renewal day) */
  "tools.snitchfeedRenewDay": 28,
  /** SnitchFeed topic id the hourly run pauses while the month is ahead of its line (e.g. a hiring-posts search; 0 = never pause) */
  "tools.snitchfeedPauseTopicId": 0,
  /** Date on which an admin allowed SnitchFeed search changes and one-off searches ("" = locked) */
  "tools.snitchfeedChangesOn": "",

  /** Monthly Claude API budget in USD, shown on the Tools page */
  "ai.monthlyBudgetUsd": 20,
  /** Claude API spend per day in USD; the app stops new Claude calls once it's reached (0 = no daily limit) */
  "ai.dailyBudgetUsd": 1,

  /**
   * Lessons for the post check, learned from the team's hand corrections. The daily
   * lead run writes them (POST /api/agent/lessons); anyone can edit them in
   * Settings. Each is one plain rule, at most 15, newest first, each starting with its date.
   */
  "curation.lessons": [] as string[],
  /** The order email lookups try the paid finders in. */
  "tools.emailFinderOrder": ["apollo", "hunter", "lusha", "prospeo"] as string[],
  /** Accounts to grow the daily lead run adds a day. */
  "grow.dailyTarget": 10,
  /**
   * When Resend's open tracking really started (ISO time), set by the webhook
   * on the first open it ever gets (tracking needs Resend's tracking DNS
   * record for your sending domain first). "" = not yet, so no email shows opens.
   */
  "email.openTrackingSince": "",
  /** Week (its Monday) for which the Sunday 11 pm weekly review reminder went out */
  "inbound.reviewReminderWeek": "",
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
type Widen<T> = T extends boolean ? boolean : T extends number ? number : T extends string ? string : T;
export type SettingValue<K extends SettingKey> = Widen<(typeof SETTING_DEFAULTS)[K]>;

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  try {
    const db = await getDb();
    const row = await db.query.settings.findFirst({ where: eq(schema.settings.key, key) });
    return (row?.value ?? SETTING_DEFAULTS[key]) as SettingValue<K>;
  } catch (error) {
    console.error("getSetting database error:", error);
    return SETTING_DEFAULTS[key] as SettingValue<K>;
  }
}

export async function getSettings<K extends SettingKey>(keys: K[]): Promise<{ [P in K]: SettingValue<P> }> {
  const out = {} as { [P in K]: SettingValue<P> };
  for (const k of keys) {
    (out as Record<string, unknown>)[k] = SETTING_DEFAULTS[k];
  }
  try {
    const db = await getDb();
    const rows = await db.select().from(schema.settings);
    const map = new Map(rows.map((r) => [r.key, r.value]));
    for (const k of keys) {
      (out as Record<string, unknown>)[k] = map.has(k) ? map.get(k) : SETTING_DEFAULTS[k];
    }
  } catch (error) {
    console.error("getSettings database error:", error);
  }
  return out;
}

export async function setSetting<K extends SettingKey>(key: K, value: SettingValue<K>, by: string): Promise<void> {
  try {
    const db = await getDb();
    await db
      .insert(schema.settings)
      .values({ key, value, updatedBy: by })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedBy: by, updatedAt: new Date() } });
  } catch (error) {
    console.error("setSetting database error:", error);
  }
}
