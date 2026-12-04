/**
 * The claim lock: once someone is on a lead, the others
 * see "Sam is on it" and can only act after taking it over on purpose, so
 * two people never send the same lead two messages.
 *
 * A lead is held by someone else when either:
 * - its owner is another active teammate (whoever sends, reaches out or moves a
 *   lead on becomes its owner), or
 * - another teammate copied its DM or opened its post in the last CLAIM_HOURS.
 *
 * Claude, the morning run and the GTM engine never hold a lead.
 */
import "server-only";
import { and, desc, eq, gte, inArray, like } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Lead } from "@/db/schema";
import { firstOf, userIdByEmail } from "./people";

export const CLAIM_HOURS = 12;
const CLAIM_LIKE = "Picked this up to reach out by %.";

export type Holder = { name: string; email: string; why: "owner" | "claim"; at: Date | null };

/** Who else holds each of these leads (missing = nobody else; free to act). */
export async function holdersFor(leads: Pick<Lead, "id" | "ownerUserId">[], meEmail: string): Promise<Map<number, Holder>> {
  const out = new Map<number, Holder>();
  if (!leads.length) return out;
  const me = meEmail.trim().toLowerCase();
  try {
    const db = await getDb();

    const ownerIds = [...new Set(leads.map((l) => l.ownerUserId).filter((x): x is number => Boolean(x)))];
    const owners = ownerIds.length
      ? await db
          .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name, active: schema.users.active })
          .from(schema.users)
          .where(inArray(schema.users.id, ownerIds))
      : [];
    const ownerById = new Map(owners.map((o) => [o.id, o]));

    const E = schema.leadEvents;
    const claims = await db
      .select({ leadId: E.leadId, actor: E.actor, at: E.createdAt })
      .from(E)
      .where(
        and(
          inArray(
            E.leadId,
            leads.map((l) => l.id),
          ),
          eq(E.type, "note"),
          like(E.body, CLAIM_LIKE),
          gte(E.createdAt, new Date(Date.now() - CLAIM_HOURS * 3_600_000)),
        ),
      )
      .orderBy(desc(E.createdAt))
      .limit(1000);
    const lastClaim = new Map<number, { actor: string; at: Date }>();
    for (const c of claims) if (!lastClaim.has(c.leadId)) lastClaim.set(c.leadId, { actor: c.actor, at: c.at });

    const names = new Map(owners.map((o) => [o.email.toLowerCase(), firstOf(o.name, o.email)]));
    for (const l of leads) {
      const o = l.ownerUserId ? ownerById.get(l.ownerUserId) : undefined;
      if (o && o.active && o.email.toLowerCase() !== me) {
        out.set(l.id, { name: firstOf(o.name, o.email), email: o.email, why: "owner", at: null });
        continue;
      }
      // An owner who is me (or none): a fresh claim by someone else still holds it.
      const c = lastClaim.get(l.id);
      if (c && c.actor.includes("@") && c.actor.toLowerCase() !== me && !o) {
        out.set(l.id, { name: names.get(c.actor.toLowerCase()) ?? firstOf("", c.actor), email: c.actor, why: "claim", at: c.at });
      }
    }
    return out;
  } catch (error) {
    console.error("holdersFor database error:", error);
    return out;
  }
}

/** Who else holds this one lead, or null. */
export async function heldByOther(lead: Pick<Lead, "id" | "ownerUserId">, meEmail: string): Promise<Holder | null> {
  return (await holdersFor([lead], meEmail)).get(lead.id) ?? null;
}

/** Take a lead over on purpose: I become its owner, and the timeline says from whom. */
export async function takeOverLead(leadId: number, meEmail: string): Promise<boolean> {
  try {
    const db = await getDb();
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    if (!lead) return false;
    const me = await userIdByEmail(meEmail);
    if (!me) return false;
    const holder = await heldByOther(lead, meEmail);
    await db.update(schema.leads).set({ ownerUserId: me }).where(eq(schema.leads.id, leadId));
    await db.insert(schema.leadEvents).values({
      leadId,
      type: "owner",
      body: holder ? `Took this over from ${holder.name}.` : "Took this lead.",
      actor: meEmail,
    });
    return true;
  } catch (error) {
    console.error("takeOverLead database error:", error);
    return false;
  }
}
