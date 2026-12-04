/**
 * Who did what on the outbound pages: three people share one queue, so every
 * send, edit, skip and "Done" shows a name. Actors are stored as user emails
 * (lead_events.actor, outbox.approvedBy); this turns them into first names.
 */
import "server-only";
import { getDb, schema } from "@/db";

export type Names = Map<string, string>;

/** Every user's first name, by lower-case email. */
export async function userNames(): Promise<Names> {
  try {
    const db = await getDb();
    const rows = await db.select({ email: schema.users.email, name: schema.users.name }).from(schema.users);
    return new Map(rows.map((r) => [r.email.toLowerCase(), firstOf(r.name, r.email)]));
  } catch (error) {
    console.error("userNames() database error:", error);
    return new Map();
  }
}

function firstOf(name: string, email: string): string {
  const n = name.trim().split(/\s+/)[0];
  if (n) return n;
  const local = email.split("@")[0]?.split(/[._-]/)[0] ?? "";
  return local ? local.charAt(0).toUpperCase() + local.slice(1) : email;
}

/** "You", "Priya", "Claude", "the GTM engine"; "" when nobody is known. */
export function who(actor: string | null | undefined, names: Names, me?: string): string {
  const a = (actor ?? "").trim();
  if (!a) return "";
  if (me && a.toLowerCase() === me.toLowerCase()) return "You";
  if (a === "claude") return "Claude";
  if (a === "system" || a === "demo" || a.startsWith("listener")) return "the GTM engine";
  return names.get(a.toLowerCase()) ?? (a.includes("@") ? firstOf("", a) : a);
}

/** The same, for the middle of a sentence ("Edited by you"). */
export function whoMid(actor: string | null | undefined, names: Names, me?: string): string {
  const w = who(actor, names, me);
  return w === "You" ? "you" : w;
}

/** The person's display name for an avatar (never "You"). */
export function personName(actor: string | null | undefined, names: Names): string {
  return who(actor, names);
}
