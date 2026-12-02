/**
 * Who an outreach email goes out as: each teammate sends from their own
 * address on the sending domain, signed with their own name, title and
 * booking link. Set on the Team page. Someone with no address set sends from
 * the default sender (OUTREACH_FROM), with the draft as it is.
 *
 * Drafts are written in the default sender's name (business.sender), so at
 * send time the sign-off and the booking link are swapped for the sender's.
 * The editor shows the sender in the footer ("Goes from … , signed …").
 */
import "server-only";
import { eq } from "drizzle-orm";
import { business } from "@/config/business";
import { getDb, schema } from "@/db";
import { unlinkSignOff } from "./email-style";
import { env } from "./env";
import { defaultPage, pageUrl, pageUrlForAddress } from "./pages";
import { firstOf } from "./people";

export type Sender = {
  /** "Sam Lee <sam@example.com>" */
  from: string;
  replyTo: string;
  /** Just the address, for the footer. */
  address: string;
  /** First name for the sign-off. "" = keep the draft's sign-off. */
  first: string;
  title: string;
  /** Their booking link, or "". */
  booking: string;
  /** Their page, the one link in an email (src/lib/pages.ts): /hi/<first name>. */
  pageUrl: string;
  /** True when this is the default sender (nothing is swapped). */
  isDefault: boolean;
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The default booking link, wherever it appears in a draft. */
const DEFAULT_BOOKING_RE = business.bookingLink ? new RegExp(`${escapeRe(business.bookingLink.replace(/\/$/, ""))}\\/?`, "g") : null;

function addressOf(from: string): string {
  return from.match(/[^\s<>]+@[^\s<>]+/)?.[0]?.toLowerCase() ?? "";
}

/** The domain every sender must use: the default sender's. */
export function sendingDomain(): string {
  return addressOf(env.outreachFrom).split("@")[1] ?? "";
}

export function defaultSender(): Sender {
  const address = addressOf(env.outreachFrom);
  return { from: env.outreachFrom, replyTo: env.outreachReplyTo || address, address, first: "", title: "", booking: "", pageUrl: pageUrl(defaultPage().slug), isDefault: true };
}

/** The sender for the person who pressed Send (their email). */
export async function senderFor(email: string | null | undefined): Promise<Sender> {
  const e = (email ?? "").trim().toLowerCase();
  if (!e.includes("@")) return defaultSender();
  const db = await getDb();
  const u = await db.query.users.findFirst({ where: eq(schema.users.email, e) });
  const address = (u?.sendFrom ?? "").trim().toLowerCase();
  if (!u || !address || address.split("@")[1] !== sendingDomain()) return defaultSender();
  if (address === addressOf(env.outreachFrom)) return defaultSender();
  const name = u.name.trim() || firstOf(u.name, u.email);
  return {
    from: `${name.replace(/[<>"]/g, "")} <${address}>`,
    replyTo: address,
    address,
    first: firstOf(u.name, u.email),
    title: u.title.trim(),
    booking: u.bookingUrl.trim(),
    pageUrl: await pageUrlForAddress(address),
    isDefault: false,
  };
}

/** The default sign-off name line ("Your Name", or the full name), and the title at the start of the next line. */
const SIGN_NAME = new RegExp(`^\\s*(${escapeRe(business.sender.firstName)}|${escapeRe(business.sender.name)})\\s*,?\\s*$`, "i");
const SIGN_TITLE = new RegExp(`^\\s*${escapeRe(business.sender.title)}\\b`, "i");

/**
 * The draft as this sender sends it: the default sender's name in the
 * sign-off becomes their first name, the default title theirs (when set), and
 * the default booking link their own (when set). Only the last few lines are
 * touched for the sign-off.
 */
export function personalizeBody(body: string, s: Sender): string {
  if (s.isDefault) return body;
  let out = body;
  if (s.booking && DEFAULT_BOOKING_RE) out = out.replace(DEFAULT_BOOKING_RE, s.booking);
  // Drafts link the default sender's page; a teammate's email links theirs.
  out = out.replace(new RegExp(`https?://[^\\s)/]+/hi/${defaultPage().slug}\\b`, "g"), s.pageUrl);
  const lines = out.replace(/\r\n/g, "\n").replace(/\s+$/, "").split("\n");
  const start = Math.max(0, lines.length - 4);
  for (let i = lines.length - 1; i >= start; i--) {
    if (SIGN_NAME.test(lines[i])) {
      lines[i] = s.first;
      const next = lines[i + 1];
      if (s.title && next !== undefined && SIGN_TITLE.test(next)) lines[i + 1] = next.replace(SIGN_TITLE, s.title);
      break;
    }
  }
  return lines.join("\n");
}

/**
 * The email as it goes out from Gmail: the sender's sign-off and links, and
 * no link in the sign-off (one link per email).
 */
export function gmailBody(body: string, s: Sender): string {
  return unlinkSignOff(personalizeBody(body, s));
}
