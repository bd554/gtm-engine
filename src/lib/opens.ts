/**
 * Email opens. Resend's open tracking works for your sending domain once
 * Resend's tracking DNS record (e.g. track.example.com) is verified: each
 * email sent from then on carries an invisible image, and Resend tells the GTM
 * engine when it loads (POST /api/webhooks/resend, "email.opened"). Click
 * tracking stays off, so links in emails are never rewritten.
 *
 * Tracking counts from the setting "email.openTrackingSince", which the
 * webhook sets on the first open it ever gets (to that email's send time), so
 * emails sent before tracking worked never show a false "Not opened yet".
 *
 * A rough signal: iPhone Mail loads every email on its own (an "open" nobody
 * read), and some apps block images (a real open never reported). A reply is
 * still the real proof.
 */
import "server-only";
import { fmtDateTime } from "./dates";
import { getSetting } from "./settings";

/** When open tracking started, or null while it hasn't yet. */
export async function openTrackingSince(): Promise<Date | null> {
  const raw = await getSetting("email.openTrackingSince");
  const d = raw ? new Date(raw) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

type Trackable = { sentAt: Date | null; resendId: string | null; openCount: number; lastOpenedAt: Date | null };

/** Whether this email could report opens: sent through Resend after tracking started. */
export function isTracked(e: Pick<Trackable, "sentAt" | "resendId">, since: Date | null): boolean {
  return Boolean(since && e.resendId && e.sentAt && e.sentAt.getTime() >= since.getTime());
}

/** "Opened 2×, last 12 Mar, 4:10 pm", "Opened 12 Mar, 4:10 pm", "Not opened yet", or "" when it can't be tracked. */
export function openLabel(e: Trackable, since: Date | null): string {
  if (!isTracked(e, since)) return "";
  if (!e.openCount) return "Not opened yet";
  const when = e.lastOpenedAt ? fmtDateTime(e.lastOpenedAt) : "";
  if (e.openCount === 1) return when ? `Opened ${when}` : "Opened";
  return `Opened ${e.openCount}×${when ? `, last ${when}` : ""}`;
}

/** Open rate for a set of emails: only the tracked ones count. */
export function openStats(rows: Trackable[], since: Date | null): { tracked: number; opened: number; rate: number | null } {
  const tracked = rows.filter((r) => isTracked(r, since));
  const opened = tracked.filter((r) => r.openCount > 0).length;
  return { tracked: tracked.length, opened, rate: tracked.length ? Math.round((opened / tracked.length) * 100) : null };
}
