import { inArray } from "drizzle-orm";
import { AtSign } from "lucide-react";
import type { ReactNode } from "react";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { fmtDateTime, todayIST } from "@/lib/dates";
import { env, integrations, type Integrations } from "@/lib/env";
import { getSettings, type SettingKey, type SettingValue } from "@/lib/settings";
import { DAILY_CAP_TOOLS, TOOLS } from "@/lib/vocab";
import {
  Badge,
  ButtonLink,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  Field,
  FormGrid,
  Input,
  Notice,
  PageHeader,
  Segmented,
  Select,
  SubmitButton,
  Textarea,
} from "@/components/ui";
import { SlackTest } from "@/components/admin/slack-test";
import { one } from "@/components/brief/text";
import {
  saveLessons,
  saveListeners,
  saveNotifications,
  saveOutreach,
  saveToolLimits,
  sendTestSlack,
} from "./actions";

export const metadata = { title: "Settings" };

/** The Vercel environment variable behind each connection. */
const ENV_VAR: Record<keyof Integrations, string> = {
  database: "DATABASE_URL",
  email: "RESEND_API_KEY",
  slack: "SLACK_WEBHOOK_URL",
  ai: "ANTHROPIC_API_KEY",
  ingest: "INGEST_API_KEY",
  cron: "CRON_SECRET",
  snitchfeed: "SNITCHFEED_API_KEY",
  resendWebhook: "RESEND_WEBHOOK_SECRET",
  ayewatch: "AYEWATCH_API_KEY",
  gmail: "GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET",
};

const TABS = [
  { key: "connections", label: "Connections" },
  { key: "outreach", label: "Outreach" },
  { key: "notifications", label: "Slack alerts" },
  { key: "listeners", label: "Listeners" },
  { key: "tools", label: "Tool limits" },
] as const;
type TabKey = (typeof TABS)[number]["key"];
type FormTab = Exclude<TabKey, "connections">;

/** The settings on each tab, with the plain name used in "Last change: …". */
const LABELS: Record<
  FormTab | "claude",
  Partial<Record<SettingKey, string>>
> = {
  outreach: {
    "outreach.dailyCap": "Emails a day",
    "outreach.verifiedOnly": "Verified only",
    "outreach.maxBouncesPerDay": "Stop after bounces",
    "outreach.sendVia": "Send from",
  },
  notifications: {
    "notify.newLead": "New lead pings",
    "notify.minScore": "Which leads ping",
    "notify.reply": "Reply pings",
    "notify.callBooked": "Call booked pings",
  },
  listeners: {
    "listeners.enabled": "Listeners on or off",
    "listeners.maxPerRun": "Posts per run",
    "listeners.maxAgeHours": "Ignore older than",
    "curation.lessons": "Post check lessons",
    "tools.emailFinderOrder": "Email lookup order",
    "grow.dailyTarget": "Accounts to grow a day",
  },
  tools: {
    "tools.limits": "Monthly limits",
    "tools.dailyCaps": "Daily caps",
    "tools.crustdataWeekly": "Crustdata a week",
    "tools.planRenewDay": "Renew day",
    "tools.capTolerancePct": "Over-target limit",
    "tools.snitchfeedRenewDay": "SnitchFeed renew day",
    "tools.snitchfeedChangesOn": "SnitchFeed changes",
  },
  /** The Claude budget card, also on the Tool limits tab. */
  claude: {
    "ai.monthlyBudgetUsd": "Claude a month",
    "ai.dailyBudgetUsd": "Claude a day",
  },
};

/** Lead tools in the limits list (Claude has its own card). */
const LIMIT_ROWS = TOOLS.filter((t) => t.key !== "anthropic");

function list(words: string[]): string {
  return words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

export default async function SettingsPage({
  searchParams,
}: PageProps<"/settings">) {
  await requirePermission("settings.manage");
  const sp = await searchParams;
  const savedParam = one(sp.saved);
  // `?saved=<tab>` is the older form of `?tab=<tab>&saved=1`.
  const tab: TabKey =
    TABS.find((t) => t.key === (one(sp.tab) || savedParam))?.key ??
    "connections";
  const saved = savedParam === "0" ? "same" : savedParam ? "changed" : null;

  let s: Record<SettingKey, SettingValue<SettingKey>> = {} as Record<SettingKey, SettingValue<SettingKey>>;
  let meta: { key: string; updatedBy: string | null; updatedAt: Date }[] = [];
  let people: { email: string; name: string }[] = [];
  try {
    const db = await getDb();
    const allKeys = Object.values(LABELS).flatMap((l) =>
      Object.keys(l),
    ) as SettingKey[];
    const [settingsResult, metaResult, peopleResult] = await Promise.all([
      getSettings(allKeys),
      db
        .select({
          key: schema.settings.key,
          updatedBy: schema.settings.updatedBy,
          updatedAt: schema.settings.updatedAt,
        })
        .from(schema.settings)
        .where(inArray(schema.settings.key, allKeys)),
      db
        .select({ email: schema.users.email, name: schema.users.name })
        .from(schema.users),
    ]);
    s = settingsResult;
    meta = metaResult;
    people = peopleResult;
  } catch (error) {
    console.error("SettingsPage database error:", error);
  }
  const conn = integrations();
  const connEntries = Object.entries(conn) as [
    keyof Integrations,
    { connected: boolean; label: string },
  ][];
  const local = !conn.database.connected;
  const notConnected = connEntries.filter(
    ([k, v]) => !v.connected && k !== "database",
  ).length;
  const limits = (s["tools.limits"] ?? {}) as Record<string, number | string>;
  const caps = (s["tools.dailyCaps"] ?? {}) as Record<string, number>;
  const nameOf = (email: string) =>
    people.find((p) => p.email === email)?.name || email.split("@")[0];

  /** "Last change: Emails a day, by Sam on 26 Nov, 6:40 pm." (what changed in the latest save, and who saved it) */
  const lastChange = (section: FormTab | "claude"): string => {
    const labels = LABELS[section];
    const rows = meta.filter((m) => m.key in labels);
    if (!rows.length) return "No changes yet: using the starting values.";
    const latest = rows.reduce((a, b) => (a.updatedAt > b.updatedAt ? a : b));
    const same = rows.filter(
      (r) =>
        r.updatedBy === latest.updatedBy &&
        Math.abs(r.updatedAt.getTime() - latest.updatedAt.getTime()) < 5000,
    );
    const what = list(
      Object.entries(labels)
        .filter(([k]) => same.some((r) => r.key === k))
        .map(([, l]) => l as string),
    );
    return `Last change: ${what}${latest.updatedBy ? `, by ${nameOf(latest.updatedBy)}` : ""} on ${fmtDateTime(latest.updatedAt)}.`;
  };
  const flash = saved ? (
    <Notice tone={saved === "changed" ? "ok" : "info"} className="mb-4">
      {saved === "changed"
        ? "Saved. It applies straight away."
        : "Nothing changed, so nothing was saved."}
    </Notice>
  ) : null;

  return (
    <div>
      <PageHeader
        title="Settings"
        description="Connections, sending limits, Slack alerts and tool limits. Changes apply straight away."
        actions={
          <ButtonLink href="/content/accounts" variant="outline">
            <AtSign size={15} aria-hidden /> Social accounts
          </ButtonLink>
        }
      />

      <Segmented
        className="mb-5"
        label="Settings sections"
        active={tab}
        items={TABS.map((t) => ({
          key: t.key,
          label: t.label,
          href:
            t.key === "connections" ? "/settings" : `/settings?tab=${t.key}`,
        }))}
      />

      {tab === "connections" ? (
        <div className="grid items-start gap-5 lg:grid-cols-[1.3fr_1fr]">
          <Card>
            <CardHeader
              title="Connections"
              description={
                notConnected
                  ? `${notConnected} not connected yet. Add the named key in Vercel (Settings, Environment Variables), then redeploy.`
                  : "Everything is connected."
              }
            />
            <ul className="divide-y divide-line/70 border-t border-line/70">
              {connEntries.map(([key, v]) => (
                <li
                  key={key}
                  className="flex items-center justify-between gap-3 px-5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-[14px] text-ink">{v.label}</p>
                    {!v.connected && key !== "database" ? (
                      <p className="text-[12.5px] text-muted">
                        Add{" "}
                        <code className="rounded bg-cream px-1 py-px font-mono text-[12px] text-ink">
                          {ENV_VAR[key]}
                        </code>
                      </p>
                    ) : null}
                  </div>
                  <span className="shrink-0">
                    {v.connected ? (
                      <Badge tone="ok">Connected</Badge>
                    ) : key === "database" ? (
                      <Badge tone="idle">This computer</Badge>
                    ) : (
                      <Badge tone="idle">Not connected</Badge>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader
              title="For Claude"
              description="Where Claude's scheduled runs send leads, briefs and usage."
            />
            <CardBody className="space-y-3">
              <div>
                <p className="text-[12.5px] font-medium text-muted">
                  API address
                </p>
                <p className="mt-0.5 break-all font-mono text-[13.5px] text-ink">
                  {env.appUrl}/api
                </p>
              </div>
              <p className="text-[13.5px] text-ink-2">
                The endpoints and what each one accepts are written up in{" "}
                <code className="rounded bg-cream px-1 py-px font-mono text-[12px]">
                  docs/API.md
                </code>{" "}
                in the project.
              </p>
              <p className="text-[13.5px] text-ink-2">
                Claude sends the ingest key with every call. The key itself
                lives only in Vercel (
                <code className="rounded bg-cream px-1 py-px font-mono text-[12px]">
                  INGEST_API_KEY
                </code>
                ) and is never shown here.
              </p>
              <p>
                {conn.ingest.connected ? (
                  <Badge tone="ok">Ingest key set</Badge>
                ) : (
                  <Badge tone="idle">Ingest key not set yet</Badge>
                )}
              </p>
              {local ? (
                <p className="text-[12.5px] text-muted">
                  This copy runs on this computer only, with its own local
                  database.
                </p>
              ) : null}
            </CardBody>
          </Card>
        </div>
      ) : null}

      {tab === "outreach" ? (
        <FormCard
          title="Outreach"
          description="How many lead emails go out in a day, and when sending stops."
          change={lastChange("outreach")}
          flash={flash}
        >
          <form action={saveOutreach} className="space-y-5">
            <Field
              label="Send from"
              htmlFor="o-via"
              hint="Gmail: Open in Gmail copies the email and opens your own Gmail, you press Send there, then I sent it. Looks typed, so it lands in Primary. Resend: the old Send button that sends from here."
            >
              <Select
                id="o-via"
                name="sendVia"
                defaultValue={s["outreach.sendVia"] === "resend" ? "resend" : "gmail"}
                options={[
                  { value: "gmail", label: "Gmail (you press Send in Gmail)" },
                  { value: "resend", label: "Resend (sends from here)" },
                ]}
              />
            </Field>
            <FormGrid>
              <Field
                label="Emails a day"
                htmlFor="o-cap"
                hint="First emails and follow-ups together, 1 to 100"
              >
                <Input
                  id="o-cap"
                  name="dailyCap"
                  type="number"
                  min={1}
                  max={100}
                  required
                  defaultValue={(s["outreach.dailyCap"] as number) ?? 0}
                />
              </Field>
              <Field
                label="Stop after bounces"
                htmlFor="o-bounce"
                hint="Sending stops for the day after this many, 1 to 50"
              >
                <Input
                  id="o-bounce"
                  name="maxBouncesPerDay"
                  type="number"
                  min={1}
                  max={50}
                  required
                  defaultValue={(s["outreach.maxBouncesPerDay"] as number) ?? 0}
                />
              </Field>
            </FormGrid>
            <div>
              <Checkbox
                name="verifiedOnly"
                defaultChecked={s["outreach.verifiedOnly"] === true}
                label="Only send to addresses marked Verified"
              />
              <p className="text-[12.5px] text-muted">
                Safer for the sending domain. Untick only if most leads have
                unverified emails.
              </p>
            </div>
            <SubmitButton>Save outreach</SubmitButton>
          </form>
        </FormCard>
      ) : null}

      {tab === "notifications" ? (
        <FormCard
          title="Slack alerts"
          description="What pings the team's Slack channel."
          change={lastChange("notifications")}
          flash={flash}
        >
          {!conn.slack.connected ? (
            <Notice tone="warn" className="mb-4">
              Slack isn&apos;t connected yet, so no pings go out. Add{" "}
              <code className="font-mono text-[12px]">SLACK_WEBHOOK_URL</code>{" "}
              in Vercel, then redeploy.
            </Notice>
          ) : null}
          <form action={saveNotifications} className="space-y-5">
            <fieldset className="border-0 p-0">
              <legend className="mb-1 text-[13px] font-semibold text-ink-2">
                Ping Slack when
              </legend>
              <div className="flex flex-col">
                <Checkbox
                  name="newLead"
                  defaultChecked={s["notify.newLead"] === true}
                  label="A new lead comes in"
                />
                <Checkbox
                  name="reply"
                  defaultChecked={s["notify.reply"] === true}
                  label="A lead replies"
                />
                <Checkbox
                  name="callBooked"
                  defaultChecked={s["notify.callBooked"] === true}
                  label="A call is booked"
                />
              </div>
            </fieldset>
            <Field
              label="Which new leads ping"
              htmlFor="n-min"
              hint="The rest still show on the Leads page, just without a ping."
              className="max-w-[420px]"
            >
              <Select
                id="n-min"
                name="minScore"
                defaultValue={String(s["notify.minScore"])}
                options={[0, 4, 5, 6].map((n) => ({
                  value: String(n),
                  label:
                    n === 0
                      ? "Every lead"
                      : n === 6
                        ? "Hot leads only (6)"
                        : n === 5
                          ? "Strong and Hot (5 and up)"
                          : "Good, Strong and Hot (4 and up)",
                }))}
              />
            </Field>
            <SubmitButton>Save alerts</SubmitButton>
          </form>
          <div className="mt-5 border-t border-line/70 pt-4">
            <SlackTest
              action={sendTestSlack}
              connected={conn.slack.connected}
            />
          </div>
        </FormCard>
      ) : null}

      {tab === "listeners" ? (
        <FormCard
          title="Listeners"
          description="The hourly run that reads SnitchFeed, AyeWatch and the rest, and checks each post."
          change={lastChange("listeners")}
          flash={flash}
        >
          <form action={saveListeners} className="space-y-5">
            <Checkbox
              name="enabled"
              defaultChecked={s["listeners.enabled"] === true}
              label="Run the hourly listeners"
            />
            <FormGrid>
              <Field
                label="Posts per run"
                htmlFor="l-max"
                hint="Most posts Claude checks each hour, 1 to 100"
              >
                <Input
                  id="l-max"
                  name="maxPerRun"
                  type="number"
                  min={1}
                  max={100}
                  required
                  defaultValue={(s["listeners.maxPerRun"] as number) ?? 25}
                />
              </Field>
              <Field
                label="Ignore posts older than (hours)"
                htmlFor="l-age"
                hint="1 to 336 (two weeks)"
              >
                <Input
                  id="l-age"
                  name="maxAgeHours"
                  type="number"
                  min={1}
                  max={336}
                  required
                  defaultValue={(s["listeners.maxAgeHours"] as number) ?? 72}
                />
              </Field>
            </FormGrid>
            <SubmitButton>Save listeners</SubmitButton>
          </form>
          <form action={saveLessons} className="mt-8 space-y-3 border-t border-line pt-6">
            <div>
              <h3 className="font-semibold text-ink">Post check lessons</h3>
              <p className="mt-1 text-[13px] text-muted">
                What the post check learned from the team&apos;s corrections. The daily lead run adds a lesson when you change a lead&apos;s score, domain or status; the hourly post check follows them. One per line, at most 15. Delete a line to drop it.
              </p>
            </div>
            <Textarea
              name="lessons"
              rows={8}
              defaultValue={(Array.isArray(s["curation.lessons"]) ? s["curation.lessons"] : []).join("\n")}
              placeholder="No lessons yet. They appear after the first daily lead run that sees your corrections."
              aria-label="Post check lessons, one per line"
            />
            <SubmitButton variant="outline">Save lessons</SubmitButton>
          </form>
        </FormCard>
      ) : null}

      {tab === "tools" ? (
        <div>
          {flash}
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
            <Card>
              <CardHeader
                title="Lead tool limits"
                description={
                  <WithChange
                    text="Each day's target is the smaller of the daily cap and what's left this month ÷ the days left, so the month stays on plan. The credit guard blocks any paid call past the target plus the over-target limit. An empty box means no limit."
                    change={lastChange("tools")}
                  />
                }
              />
              <form action={saveToolLimits}>
                <div className="hidden grid-cols-[minmax(140px,1fr)_minmax(170px,1fr)_minmax(170px,1fr)] gap-4 border-y border-line bg-cream/50 px-5 py-2.5 text-[12.5px] font-medium text-muted sm:grid">
                  <span>Tool</span>
                  <span>Plan limit</span>
                  <span>Most in one day</span>
                </div>
                <ul className="border-t border-line sm:border-t-0">
                  {LIMIT_ROWS.map((t) => {
                    const hasCap = (
                      DAILY_CAP_TOOLS as readonly string[]
                    ).includes(t.key);
                    const weekly = s["tools.crustdataWeekly"];
                    return (
                      <li
                        key={t.key}
                        className="grid grid-cols-2 items-center gap-x-4 gap-y-2 border-b border-line/70 px-5 py-2 sm:grid-cols-[minmax(140px,1fr)_minmax(170px,1fr)_minmax(170px,1fr)]"
                      >
                        <p className="col-span-2 font-semibold text-ink sm:col-span-1">
                          {t.label}{" "}
                          <span className="text-[12.5px] font-normal text-muted">
                            {t.unit}
                          </span>
                        </p>
                        {t.key === "crustdata" ? (
                          <LimitInput
                            id="t-crust"
                            name="crustdataWeekly"
                            defaultValue={typeof weekly === "number" ? weekly : ""}
                            suffix="a week"
                            max={100_000}
                            label={`${t.label} ${t.unit} a week`}
                          />
                        ) : (
                          <LimitInput
                            id={`t-${t.key}`}
                            name={`limit_${t.key}`}
                            defaultValue={
                              typeof limits[t.key] === "number"
                                ? limits[t.key]
                                : ""
                            }
                            suffix="a month"
                            label={`${t.label} ${t.unit} a month`}
                          />
                        )}
                        {t.key === "crustdata" ? (
                          <LimitInput
                            id="c-crust-day"
                            name="crustdataRunDayCap"
                            defaultValue={typeof s["tools.crustdataRunDayCap"] === "number" ? s["tools.crustdataRunDayCap"] : ""}
                            suffix="a run day (Mon, Thu)"
                            step="any"
                            label={`${t.label} ${t.unit} on each run day, Monday and Thursday`}
                          />
                        ) : hasCap ? (
                          <LimitInput
                            id={`c-${t.key}`}
                            name={`cap_${t.key}`}
                            defaultValue={
                              typeof caps[t.key] === "number" ? caps[t.key] : ""
                            }
                            suffix="a day"
                            step="any"
                            label={`${t.label} ${t.unit} a day`}
                          />
                        ) : (
                          <p className="text-[13px] text-muted">No daily cap</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <div className="space-y-4 px-5 pt-4 pb-5">
                  <label
                    htmlFor="t-renew"
                    className="flex flex-wrap items-center gap-2 text-[14px] text-ink-2"
                  >
                    Free plans renew on day
                    <span className="w-20">
                      <Input
                        id="t-renew"
                        name="planRenewDay"
                        type="number"
                        min={1}
                        max={31}
                        required
                        defaultValue={(s["tools.planRenewDay"] as number) ?? 21}
                      />
                    </span>
                    of each month (the last day in short months).
                  </label>
                  <label
                    htmlFor="t-sf-renew"
                    className="flex flex-wrap items-center gap-2 text-[14px] text-ink-2"
                  >
                    SnitchFeed&apos;s month starts on day
                    <span className="w-20">
                      <Input
                        id="t-sf-renew"
                        name="snitchfeedRenewDay"
                        type="number"
                        min={1}
                        max={31}
                        required
                        defaultValue={(s["tools.snitchfeedRenewDay"] as number) ?? 28}
                      />
                    </span>
                  </label>
                  <label
                    htmlFor="t-tol"
                    className="flex flex-wrap items-center gap-2 text-[14px] text-ink-2"
                  >
                    A day may go over its target by up to
                    <span className="w-20">
                      <Input
                        id="t-tol"
                        name="capTolerancePct"
                        type="number"
                        min={0}
                        max={25}
                        step="0.5"
                        required
                        defaultValue={(s["tools.capTolerancePct"] as number) ?? 5}
                      />
                    </span>
                    % before the credit guard blocks the next paid call.
                  </label>
                  <label htmlFor="t-finder" className="flex flex-wrap items-center gap-2 text-[14px] text-ink-2">
                    Email lookups try
                    <span className="w-[230px]">
                      <Select
                        id="t-finder"
                        name="emailFinderFirst"
                        options={[
                          { value: "apollo", label: "Apollo first, Prospeo last" },
                          { value: "prospeo", label: "Prospeo first, then Apollo" },
                        ]}
                        defaultValue={(s["tools.emailFinderOrder"] as string[] | undefined)?.[0] === "prospeo" ? "prospeo" : "apollo"}
                      />
                    </span>
                    (the morning run, the hourly task and the fast track all follow it).
                  </label>
                  <SubmitButton>Save tool limits</SubmitButton>
                </div>
              </form>
            </Card>

            <div className="space-y-5">
              <Card>
                <CardHeader
                  title="Claude budget"
                  description={
                    <WithChange
                      text="Every Claude call the GTM engine makes counts. Once a limit is reached, new Claude calls wait until it resets or you raise it."
                      change={lastChange("claude")}
                    />
                  }
                />
                <CardBody>
                  <form action={saveToolLimits} className="space-y-4">
                    <Field
                      label="Most a month (US dollars)"
                      htmlFor="t-ai"
                      hint="Resets on the 1st. 0 means no monthly limit."
                    >
                      <Input
                        id="t-ai"
                        name="monthlyBudgetUsd"
                        type="number"
                        min={0}
                        max={10_000}
                        step="0.01"
                        required
                        defaultValue={(s["ai.monthlyBudgetUsd"] as number) ?? 20}
                      />
                    </Field>
                    <Field
                      label="Most a day (US dollars)"
                      htmlFor="t-ai-day"
                      hint="Resets at midnight, your time. 0 means no daily limit."
                    >
                      <Input
                        id="t-ai-day"
                        name="dailyBudgetUsd"
                        type="number"
                        min={0}
                        max={10_000}
                        step="0.01"
                        required
                        defaultValue={(s["ai.dailyBudgetUsd"] as number) ?? 1}
                      />
                    </Field>
                    <div className="pt-1">
                      <SubmitButton>Save Claude budget</SubmitButton>
                    </div>
                  </form>
                </CardBody>
              </Card>

              <Card>
                <CardHeader
                  title="SnitchFeed changes"
                  description="Changing a SnitchFeed search re-scans the past month (it can cost dozens of credits), and one-off searches spend credits outside the plan. The credit guard blocks both unless you allow them for today."
                />
                <CardBody className="space-y-3">
                  <p className="text-[14px] text-ink-2">
                    {s["tools.snitchfeedChangesOn"] === todayIST() ? (
                      <>
                        <span className="font-semibold text-ink">
                          Allowed today.
                        </span>{" "}
                        Locks again at midnight.
                      </>
                    ) : (
                      <>
                        <span className="font-semibold text-ink">Locked.</span>{" "}
                        Searches keep running as set; only changes are blocked.
                      </>
                    )}
                  </p>
                  <form action={saveToolLimits}>
                    <input
                      type="hidden"
                      name="snitchfeedChanges"
                      value={
                        s["tools.snitchfeedChangesOn"] === todayIST()
                          ? "lock"
                          : "today"
                      }
                    />
                    <SubmitButton variant="outline">
                      {s["tools.snitchfeedChangesOn"] === todayIST()
                        ? "Lock again"
                        : "Allow changes today"}
                    </SubmitButton>
                  </form>
                </CardBody>
              </Card>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** A settings tab: one card with its form, the last change and the saved note. */
function FormCard({
  title,
  description,
  change,
  flash,
  children,
}: {
  title: string;
  description: string;
  change: string;
  flash: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="max-w-[720px]">
      <CardHeader
        title={title}
        description={<WithChange text={description} change={change} />}
      />
      <CardBody>
        {flash}
        {children}
      </CardBody>
    </Card>
  );
}

/** A card's one-line description with the "Last change: …" line under it. */
function WithChange({ text, change }: { text: string; change: string }) {
  return (
    <>
      {text}
      <span className="mt-1 block text-[12.5px]">{change}</span>
    </>
  );
}

/** A number box with a small unit after it ("a month"), for the limits list. */
function LimitInput({
  id,
  name,
  defaultValue,
  suffix,
  label,
  step,
  max = 1_000_000,
}: {
  id: string;
  name: string;
  defaultValue: number | string;
  suffix: string;
  label: string;
  step?: string;
  max?: number;
}) {
  return (
    <div className="flex items-center gap-2">
      <div className="w-20 shrink-0 sm:w-24">
        <Input
          id={id}
          name={name}
          type="number"
          min={0}
          max={max}
          step={step}
          defaultValue={defaultValue}
          aria-label={label}
          placeholder="None"
        />
      </div>
      <span className="text-[13px] whitespace-nowrap text-muted">{suffix}</span>
    </div>
  );
}
