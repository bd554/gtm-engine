"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { business } from "@/config/business";
import { requirePermission } from "@/lib/auth";
import { todayIST } from "@/lib/dates";
import { env } from "@/lib/env";
import { postToSlack } from "@/lib/notify";
import { SETTING_DEFAULTS, getSettings, setSetting, type SettingKey, type SettingValue } from "@/lib/settings";
import { DAILY_CAP_TOOLS, TOOLS } from "@/lib/vocab";

/* Form values arrive as strings: coerce, fall back on junk, then clamp. */
const num = (min: number, max: number, fallback: number, decimals = 0) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.replace(/[,\s\p{Sc}]/gu, "") : v),
    z.coerce
      .number()
      .catch(fallback)
      .transform((n) => {
        const f = 10 ** decimals;
        return Math.min(max, Math.max(min, Math.round(n * f) / f));
      }),
  );
const bool = z.preprocess((v) => v === "on" || v === "true", z.boolean());

function fields(formData: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of formData.entries()) if (typeof v === "string") out[k] = v;
  return out;
}

/** JSON with sorted object keys, so {a,b} and {b,a} compare equal. */
function stable(v: unknown): string {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    return `{${Object.keys(v as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/**
 * Save only the settings whose value changed, so each setting's "changed by"
 * stays true (Settings shows who changed what last). Returns how many changed.
 */
async function saveChanged(values: { [K in SettingKey]?: SettingValue<K> }, by: string): Promise<number> {
  const keys = Object.keys(values) as SettingKey[];
  const current = await getSettings(keys);
  let changed = 0;
  for (const k of keys) {
    const v = values[k];
    if (v === undefined || stable(v) === stable(current[k])) continue;
    await setSetting(k, v as SettingValue<typeof k>, by);
    changed += 1;
  }
  return changed;
}

function saved(tab: string, changed: number): never {
  revalidatePath("/settings");
  redirect(`/settings?tab=${tab}&saved=${changed ? 1 : 0}`);
}

const Outreach = z.object({
  dailyCap: num(1, 100, SETTING_DEFAULTS["outreach.dailyCap"]),
  verifiedOnly: bool,
  maxBouncesPerDay: num(1, 50, SETTING_DEFAULTS["outreach.maxBouncesPerDay"]),
  sendVia: z.enum(["gmail", "resend"]).catch("gmail"),
});

export async function saveOutreach(formData: FormData): Promise<void> {
  const user = await requirePermission("settings.manage");
  const v = Outreach.parse(fields(formData));
  const n = await saveChanged(
    { "outreach.dailyCap": v.dailyCap, "outreach.verifiedOnly": v.verifiedOnly, "outreach.maxBouncesPerDay": v.maxBouncesPerDay, "outreach.sendVia": v.sendVia },
    user.email,
  );
  saved("outreach", n);
}

const Notifications = z.object({
  newLead: bool,
  minScore: num(0, 6, SETTING_DEFAULTS["notify.minScore"]),
  reply: bool,
  callBooked: bool,
});

export async function saveNotifications(formData: FormData): Promise<void> {
  const user = await requirePermission("settings.manage");
  const v = Notifications.parse(fields(formData));
  const n = await saveChanged(
    { "notify.newLead": v.newLead, "notify.minScore": v.minScore, "notify.reply": v.reply, "notify.callBooked": v.callBooked },
    user.email,
  );
  saved("notifications", n);
}

const Listeners = z.object({
  enabled: bool,
  maxPerRun: num(1, 100, SETTING_DEFAULTS["listeners.maxPerRun"]),
  maxAgeHours: num(1, 336, SETTING_DEFAULTS["listeners.maxAgeHours"]),
});

export async function saveListeners(formData: FormData): Promise<void> {
  const user = await requirePermission("settings.manage");
  const v = Listeners.parse(fields(formData));
  const n = await saveChanged(
    { "listeners.enabled": v.enabled, "listeners.maxPerRun": v.maxPerRun, "listeners.maxAgeHours": v.maxAgeHours },
    user.email,
  );
  saved("listeners", n);
}

/** Post check lessons: one per line, at most 15, each at most 300 characters. */
export async function saveLessons(formData: FormData): Promise<void> {
  const user = await requirePermission("settings.manage");
  const raw = formData.get("lessons");
  const lessons = [
    ...new Set(
      (typeof raw === "string" ? raw : "")
        .split(/\r?\n/)
        .map((l) => l.replace(/\s+/g, " ").trim())
        .filter((l) => l.length >= 5)
        .map((l) => l.slice(0, 300)),
    ),
  ].slice(0, 15);
  const n = await saveChanged({ "curation.lessons": lessons }, user.email);
  saved("listeners", n);
}

const limitValue = num(0, 1_000_000, 0);

/**
 * Tool limits and the Claude budget (two forms on the Tool limits tab, one
 * action). Only the fields a form sends are touched:
 * - `limit_<tool>`: monthly plan limit; blank removes it.
 * - `cap_<tool>`: most in one IST day (the morning run reads these); blank removes it.
 * - `crustdataWeekly`: Crustdata credits a week; blank or 0 = no weekly limit.
 * - `planRenewDay`: the day the free plans renew.
 * - `monthlyBudgetUsd` / `dailyBudgetUsd`: the Claude budget; 0 = no limit.
 * - `capTolerancePct`: how far past its target a day may go before the credit guard blocks (0-25).
 * - `snitchfeedRenewDay`: the day SnitchFeed's month starts.
 * - `snitchfeedChanges`: "today" allows SnitchFeed search changes and one-off searches until midnight; "lock" ends that.
 */
export async function saveToolLimits(formData: FormData): Promise<void> {
  const user = await requirePermission("settings.manage");
  const f = fields(formData);
  const has = (k: string) => Object.prototype.hasOwnProperty.call(f, k);
  const current = await getSettings(["tools.limits", "tools.dailyCaps"]);
  const values: { [K in SettingKey]?: SettingValue<K> } = {};

  if (TOOLS.some((t) => has(`limit_${t.key}`))) {
    const limits: Record<string, number> = { ...(current["tools.limits"] ?? {}) };
    for (const t of TOOLS) {
      if (!has(`limit_${t.key}`)) continue;
      const raw = f[`limit_${t.key}`].trim();
      if (raw) limits[t.key] = limitValue.parse(raw);
      else delete limits[t.key];
    }
    values["tools.limits"] = limits;
  }
  if (DAILY_CAP_TOOLS.some((k) => has(`cap_${k}`))) {
    const caps: Record<string, number> = { ...(current["tools.dailyCaps"] ?? {}) };
    for (const k of DAILY_CAP_TOOLS) {
      if (!has(`cap_${k}`)) continue;
      const raw = f[`cap_${k}`].trim();
      if (raw) caps[k] = limitValue.parse(raw);
      else delete caps[k];
    }
    values["tools.dailyCaps"] = caps;
  }
  if (has("emailFinderFirst")) {
    values["tools.emailFinderOrder"] = f.emailFinderFirst === "prospeo" ? ["prospeo", "apollo", "hunter", "lusha"] : ["apollo", "hunter", "lusha", "prospeo"];
  }
  if (has("planRenewDay")) values["tools.planRenewDay"] = num(1, 31, SETTING_DEFAULTS["tools.planRenewDay"]).parse(f.planRenewDay);
  if (has("crustdataRunDayCap")) values["tools.crustdataRunDayCap"] = num(0, 1000, 0, 2).parse(f.crustdataRunDayCap.trim() || "0");
  if (has("crustdataWeekly")) values["tools.crustdataWeekly"] = num(0, 100_000, 0).parse(f.crustdataWeekly.trim() || "0");
  if (has("capTolerancePct")) values["tools.capTolerancePct"] = num(0, 25, SETTING_DEFAULTS["tools.capTolerancePct"], 1).parse(f.capTolerancePct);
  if (has("snitchfeedRenewDay")) values["tools.snitchfeedRenewDay"] = num(1, 31, SETTING_DEFAULTS["tools.snitchfeedRenewDay"]).parse(f.snitchfeedRenewDay);
  if (has("snitchfeedChanges")) values["tools.snitchfeedChangesOn"] = f.snitchfeedChanges === "today" ? todayIST() : "";
  if (has("monthlyBudgetUsd")) values["ai.monthlyBudgetUsd"] = num(0, 10_000, SETTING_DEFAULTS["ai.monthlyBudgetUsd"], 2).parse(f.monthlyBudgetUsd);
  if (has("dailyBudgetUsd")) values["ai.dailyBudgetUsd"] = num(0, 10_000, SETTING_DEFAULTS["ai.dailyBudgetUsd"], 2).parse(f.dailyBudgetUsd);

  const n = await saveChanged(values, user.email);
  revalidatePath("/tools");
  saved("tools", n);
}

export type SlackTestResult = { ok: boolean; message: string } | null;

export async function sendTestSlack(): Promise<SlackTestResult> {
  const user = await requirePermission("settings.manage");
  if (!env.slackWebhookUrl) {
    return { ok: false, message: "Slack isn't connected yet. Add SLACK_WEBHOOK_URL in Vercel, then redeploy." };
  }
  const ok = await postToSlack(`Test message from ${business.appName}, sent by ${user.name || user.email}. Alerts will arrive here.`);
  return ok
    ? { ok: true, message: "Sent. Check the Slack channel the webhook posts to." }
    : { ok: false, message: "Slack didn't accept the message. Check that the webhook URL is still valid." };
}
