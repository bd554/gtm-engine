/**
 * Each sender's page: one link in an email, like a Linktree, at
 * /hi/<first name>. It shows the main call to action (business.company.signupUrl)
 * and "Book a call with <name>" (their own booking link), so an email needs a
 * single link and every teammate's link goes to their own calendar.
 *
 * The page lives on the GTM engine's own address (APP_URL), so when you move
 * the app to your own domain and update APP_URL, new links move with it.
 */
import "server-only";
import { business } from "@/config/business";
import { getDb, schema } from "@/db";
import { env } from "./env";
import { firstOf } from "./people";

/** The main call-to-action link every email and page points to. */
export const JOIN_URL = business.company.signupUrl;
/** The default sender's booking link. */
export const DEFAULT_BOOKING = business.bookingLink;

export type SenderPage = {
  slug: string;
  first: string;
  fullName: string;
  /** business.sender.title when none is set on the Team page. */
  title: string;
  /** Their sending address (reply-to and the fallback when there's no booking link). */
  address: string;
  /** Their booking link, or "" (the page then says "Reply to my email"). */
  booking: string;
};

/** "Sam" → "sam". */
export function slugOf(first: string): string {
  return (
    first
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "") || "team"
  );
}

export function pageUrl(slug: string): string {
  return `${env.appUrl}/hi/${slug}`;
}

function addressOf(from: string): string {
  return from.match(/[^\s<>]+@[^\s<>]+/)?.[0]?.toLowerCase() ?? "";
}

/** The default sender's page (OUTREACH_FROM, else business.sender). */
export function defaultPage(): SenderPage {
  const fullName = env.outreachFrom.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || business.sender.name;
  const first = fullName === business.sender.name ? business.sender.firstName : firstOf(fullName, addressOf(env.outreachFrom));
  return { slug: slugOf(first), first, fullName, title: business.sender.title, address: addressOf(env.outreachFrom), booking: DEFAULT_BOOKING };
}

/**
 * Everyone who sends: the default sender first, then each active teammate with
 * their own address on the sending domain. A teammate without one sends as the
 * default sender, so their booking link (if set) becomes the default page's.
 */
export async function senderPages(): Promise<SenderPage[]> {
  let users: { active: boolean; name: string; email: string; sendFrom: string; bookingUrl: string; title: string }[] = [];
  try {
    const db = await getDb();
    users = await db.select().from(schema.users);
  } catch (error) {
    console.error("senderPages database error:", error);
    return [defaultPage()];
  }
  const base = defaultPage();
  const domain = base.address.split("@")[1] ?? "";
  const out: SenderPage[] = [base];
  for (const u of users.filter((x) => x.active)) {
    const address = u.sendFrom.trim().toLowerCase();
    const own = address && address.split("@")[1] === domain && address !== base.address;
    if (!own) {
      if (u.bookingUrl.trim() && base.booking === DEFAULT_BOOKING && firstOf(u.name, u.email).toLowerCase() === base.first.toLowerCase()) {
        base.booking = u.bookingUrl.trim();
      }
      continue;
    }
    const first = firstOf(u.name, u.email);
    let slug = slugOf(first);
    if (out.some((p) => p.slug === slug)) slug = slugOf(u.name || address.split("@")[0]);
    if (out.some((p) => p.slug === slug)) continue;
    out.push({ slug, first, fullName: u.name.trim() || first, title: u.title.trim() || business.sender.title, address, booking: u.bookingUrl.trim() });
  }
  return out;
}

export async function pageForSlug(slug: string): Promise<SenderPage | null> {
  const s = slug.trim().toLowerCase();
  return (await senderPages()).find((p) => p.slug === s) ?? null;
}

/** The page link for a sending address ("" address = the default sender). */
export async function pageUrlForAddress(address: string): Promise<string> {
  const pages = await senderPages();
  const a = address.trim().toLowerCase();
  return pageUrl((pages.find((p) => p.address === a) ?? pages[0]).slug);
}
