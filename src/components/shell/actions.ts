"use server";

/**
 * Quick lead search for the command menu (⌘K / Ctrl+K).
 * Name, team name, company, email or city; open leads first, at most 8.
 */
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { leadTier } from "@/lib/score-words";

export type QuickLead = { id: number; title: string; sub: string; tier: string; status: string };

export async function searchLeadsQuick(q: string): Promise<QuickLead[]> {
  const user = await requireUser();
  if (!user.permissions.has("leads.view")) return [];
  const term = (q ?? "").trim().slice(0, 80);
  if (term.length < 2) return [];
  const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const L = schema.leads;
  try {
    const db = await getDb();
    const rows = await db
      .select()
      .from(L)
      .where(and(eq(L.side, "client"), eq(L.archived, false), or(ilike(L.label, like), ilike(L.name, like), ilike(L.company, like), ilike(L.email, like), ilike(L.city, like))))
      .orderBy(sql`case when ${L.status} in ('Lost', 'Won') then 1 else 0 end`, desc(L.createdAt))
      .limit(8);
    return rows.map((l) => ({
      id: l.id,
      title: l.label || l.name || l.company || `Lead #${l.id}`,
      sub: [l.label ? l.name : "", l.company && l.company !== (l.label || l.name) ? l.company : "", l.city].filter(Boolean).join(" · "),
      tier: leadTier(l),
      status: l.status,
    }));
  } catch (error) {
    console.error("searchLeadsQuick database error:", error);
    return [];
  }
}