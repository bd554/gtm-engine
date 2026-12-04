import "server-only";
/**
 * Who is who, for collaboration: turn a stored actor ("sam.lee@...",
 * "claude", "system", "listener:snitchfeed") into a short display name.
 */
import { getDb, schema } from "@/db";
import { business } from "@/config/business";

export type Teammate = {
  id: number;
  email: string;
  name: string;
  /** First name, for avatars and sentences ("Sam"). */
  first: string;
  /** Unique label for menus: the first name, or "Sam (example.com)" when two people share it. */
  label: string;
  role: string;
};

/** First name from a user's name, else from the email. */
export function firstOf(name: string | null | undefined, email: string): string {
  const n = (name ?? "").trim().split(/\s+/)[0];
  if (n) return n;
  const local = email.split("@")[0]?.split(/[._-]/)[0] ?? "";
  return local ? local.charAt(0).toUpperCase() + local.slice(1) : "Someone";
}

/** Active teammates, admins first, then by name. Returns a synthetic teammate when no users exist (e.g., in auth-disabled mode). */
export async function teammates(): Promise<Teammate[]> {
  try {
    const db = await getDb();
    const rows = await db
      .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name, role: schema.users.role, active: schema.users.active })
      .from(schema.users);

    // If no users exist, return a synthetic teammate based on business config
    // This handles the auth-disabled mode where no users have been seeded
    if (rows.length === 0) {
      return [
        {
          id: 0,
          email: business.sender.email.toLowerCase(),
          name: business.sender.name,
          first: firstOf(business.sender.name, business.sender.email),
          label: firstOf(business.sender.name, business.sender.email),
          role: "admin",
        },
      ];
    }

    const team = rows
      .filter((r) => r.active)
      .map((r) => ({ id: r.id, email: r.email.toLowerCase(), name: r.name, first: firstOf(r.name, r.email), label: "", role: r.role }))
      .sort((a, b) => (a.role === b.role ? a.first.localeCompare(b.first) : a.role === "admin" ? -1 : 1));
    for (const t of team) {
      const twin = team.some((o) => o.id !== t.id && o.first.toLowerCase() === t.first.toLowerCase());
      t.label = twin ? `${t.first} (${t.email.split("@")[1] ?? t.email})` : t.first;
    }
    return team;
  } catch (error) {
    // If database is unavailable or query fails, return a synthetic teammate
    console.error("teammates() database error:", error);
    return [
      {
        id: 0,
        email: business.sender.email.toLowerCase(),
        name: business.sender.name,
        first: firstOf(business.sender.name, business.sender.email),
        label: firstOf(business.sender.name, business.sender.email),
        role: "admin",
      },
    ];
  }
}

export type Actor = { name: string; bot: boolean };

/** Display name for a stored actor string. */
export function actorOf(raw: string | null | undefined, team: Teammate[]): Actor {
  const a = (raw ?? "").trim();
  const low = a.toLowerCase();
  if (!a || low === "system" || low.startsWith("listener") || low === "api" || low === "import") return { name: "GTM engine", bot: true };
  if (low === "claude" || low.startsWith("claude")) return { name: "Claude", bot: true };
  const mate = team.find((t) => t.email === low);
  if (mate) return { name: mate.first, bot: false };
  if (low.includes("@")) return { name: firstOf("", low), bot: false };
  // Free-text names ("Sam", "Added by hand by Sam").
  const m = /by\s+(\S+)/i.exec(a);
  return { name: m ? m[1] : a.split(/\s+/)[0], bot: false };
}

/** A teammate's user id from their email (for owners). Null for Claude, the engine or unknown people. */
export async function userIdByEmail(email: string | null | undefined): Promise<number | null> {
  try {
    const e = (email ?? "").trim().toLowerCase();
    if (!e.includes("@")) return null;
    const db = await getDb();
    const row = await db.query.users.findFirst({ where: (u, { eq: is }) => is(u.email, e), columns: { id: true, active: true } });
    return row?.active ? row.id : null;
  } catch (error) {
    console.error("userIdByEmail database error:", error);
    return null;
  }
}
