/**
 * Configuration read from environment variables (your host's environment
 * settings in production, .env.local on a laptop). Business facts (company
 * name, sender, links) live in src/config/business.ts instead.
 *
 * Every integration is optional: when its key is missing, the feature shows
 * "not connected" in the app instead of failing. Values are never sent to the
 * browser; only the yes/no "is it connected" flags are.
 */
import "server-only";
import { business } from "@/config/business";

function str(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

export const env = {
  appUrl: (str("APP_URL") ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")).replace(/\/$/, ""),
  isProd: process.env.NODE_ENV === "production",

  /** Comma-separated emails that are always admins (bootstraps the first login). */
  adminEmails: (str("ADMIN_EMAILS") ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),

  databaseUrl: str("DATABASE_URL"),

  resendApiKey: str("RESEND_API_KEY"),
  /** Sender for sign-in links */
  authEmailFrom: str("AUTH_EMAIL_FROM") ?? `${business.appName} <${business.sender.email}>`,
  /** Sender for lead emails (defaults to business.sender) */
  outreachFrom: str("OUTREACH_FROM") ?? `${business.sender.name} <${business.sender.email}>`,
  outreachReplyTo: str("OUTREACH_REPLY_TO") ?? business.sender.email,
  /** Resend webhook signing secret (whsec_...), for bounces and complaints */
  resendWebhookSecret: str("RESEND_WEBHOOK_SECRET"),

  slackWebhookUrl: str("SLACK_WEBHOOK_URL"),
  /** Optional: also email new-lead alerts here */
  notifyEmail: str("NOTIFY_EMAIL"),

  anthropicApiKey: str("ANTHROPIC_API_KEY"),
  anthropicModel: str("ANTHROPIC_MODEL") ?? "claude-opus-5-5",
  /** Post checking (curation) only: a small, cheap model is enough for a yes/no with facts. */
  curationModel: str("CURATION_MODEL") ?? "claude-haiku-5-5",
  /** Writes the public reply to a new lead's post (a few a day), so it's worth a stronger writer than curation. */
  replyModel: str("REPLY_MODEL") ?? "claude-sonnet-5-5",

  /** Bearer key Claude (or any script) uses to push leads, briefs and usage in */
  ingestApiKey: str("INGEST_API_KEY"),
  /** Bearer key the scheduler (GitHub Actions / Vercel Cron) uses for /api/cron/* */
  cronSecret: str("CRON_SECRET"),

  /** Prospeo API key: hand-added leads get their email looked up right away */
  prospeoApiKey: str("PROSPEO_API_KEY"),
  /** Instagram API tokens, one per account: "yourbrand=TOKEN;yourname=TOKEN". Meta system-user tokens (EAA…) never expire; Instagram Login tokens (IG…) are refreshed weekly into the secrets table. */
  instagramTokens: str("INSTAGRAM_TOKENS"),

  snitchfeedApiKey: str("SNITCHFEED_API_KEY"),
  snitchfeedApiBase: (str("SNITCHFEED_API_BASE") ?? "https://api.snitchfeed.com").replace(/\/$/, ""),

  /** AyeWatch API key: the app sets the webhook, reads its secret and manages monitors */
  ayewatchApiKey: str("AYEWATCH_API_KEY"),
  /** Optional: AyeWatch's webhook secret. Without it, the app reads it from AyeWatch with the API key. */
  ayewatchWebhookSecret: str("AYEWATCH_WEBHOOK_SECRET"),
  /**
   * Google OAuth client for "Connect Gmail": Open in Gmail writes the draft
   * into the sender's own Gmail and the engine sees when it was sent. Usually an
   * internal app on your Google Workspace; scopes gmail.compose + gmail.metadata.
   */
  googleClientId: str("GOOGLE_CLIENT_ID"),
  googleClientSecret: str("GOOGLE_CLIENT_SECRET"),
};

/** Yes/no flags that are safe to show in the UI. */
export function integrations() {
  return {
    database: { connected: Boolean(env.databaseUrl), label: env.databaseUrl ? "Hosted Postgres" : "Local database (this computer only)" },
    email: { connected: Boolean(env.resendApiKey), label: "Resend (sign-in links and lead emails)" },
    slack: { connected: Boolean(env.slackWebhookUrl), label: "Slack alerts" },
    ai: { connected: Boolean(env.anthropicApiKey), label: `Claude API (${env.anthropicModel}; posts: ${env.curationModel}; replies: ${env.replyModel})` },
    ingest: { connected: Boolean(env.ingestApiKey), label: "Ingest key (Claude pushes leads and briefs)" },
    cron: { connected: Boolean(env.cronSecret), label: "Scheduler key (hourly listener run)" },
    snitchfeed: { connected: Boolean(env.snitchfeedApiKey), label: "SnitchFeed API" },
    resendWebhook: { connected: Boolean(env.resendWebhookSecret), label: "Resend webhook (bounces, complaints)" },
    ayewatch: { connected: Boolean(env.ayewatchApiKey), label: "AyeWatch (X posts)" },
    gmail: { connected: Boolean(env.googleClientId && env.googleClientSecret), label: "Google (Connect Gmail: drafts in your Gmail, sent emails marked by themselves)" },
  };
}
export type Integrations = ReturnType<typeof integrations>;
