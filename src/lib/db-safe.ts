/**
 * Safe database access for auth-disabled mode.
 * When AUTH_ENABLED = false and tables don't exist, returns empty/default values
 * instead of crashing. This allows the app to boot without needing migrations first.
 */
import "server-only";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Lead, Brief, Post, User, OutboxItem, LeadEvent } from "@/db/schema";
import { todayIST } from "./dates";
import { AUTH_ENABLED } from "./auth";
import { firstOf } from "./people";
import { business } from "@/config/business";

/** Check if database tables exist by attempting a simple query. */
export async function dbIsReady(): Promise<boolean> {
  if (!AUTH_ENABLED) {
    // In auth-disabled mode, we skip DB checks for graceful startup
    return false;
  }
  try {
    const db = await getDb();
    // Try to query the briefs table - if it exists, we're good
    await db.query.briefs.findFirst({ columns: { id: true } });
    return true;
  } catch {
    return false;
  }
}

/** Safe wrapper that returns empty arrays/object when DB is not ready. */
export async function safeDbOperation<T>(operation: () => Promise<T>): Promise<T> {
  if (!AUTH_ENABLED) {
    // In auth-disabled mode, return empty/default
    return null as unknown as T;
  }
  try {
    return await operation();
  } catch {
    return null as unknown as T;
  }
}

/** Get user info for display, using synthetic user when DB not ready. */
export async function getDisplayUser(): Promise<{ name: string; email: string; role: string }> {
  if (!AUTH_ENABLED) {
    return {
      name: business.sender.name,
      email: business.sender.email.toLowerCase(),
      role: "admin",
    };
  }
  return {
    name: business.sender.name,
    email: business.sender.email.toLowerCase(),
    role: "admin",
  };
}

/** Safe leads count query. */
export async function safeLeadsCount(): Promise<number> {
  const result = await safeDbOperation(async () => {
    const db = await getDb();
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.leads)
      .limit(1);
    return n;
  });
  return result ?? 0;
}

/** Safe outbox drafts count. */
export async function safeDraftsCount(): Promise<number> {
  const result = await safeDbOperation(async () => {
    const db = await getDb();
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.outbox)
      .where(sql`status = 'Drafted'`)
      .limit(1);
    return n;
  });
  return result ?? 0;
}

/** Safe DM wait count. */
export async function safeDmsCount(): Promise<number> {
  const result = await safeDbOperation(async () => {
    const db = await getDb();
    // Use a simpler query that doesn't require complex joins
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.leads)
      .where(sql`side = 'client' and channel ilike '%dm%' or channel = ''`)
      .limit(1);
    return n;
  });
  return result ?? 0;
}

/** Safe sidebar badges. */
export async function safeSidebarBadges(): Promise<{ newLeads: number; reachOut: number }> {
  const [newLeads, drafts, dms] = await Promise.all([
    safeLeadsCount(),
    safeDraftsCount(),
    safeDmsCount(),
  ]);
  return { newLeads, reachOut: drafts + dms };
}

/** Safe brief query for today. */
export async function safeTodaysBrief(): Promise<Brief | undefined> {
  const result = await safeDbOperation(async () => {
    const db = await getDb();
    return await db.query.briefs.findFirst({ where: sql`date = ${todayIST()}` });
  });
  return result ?? undefined;
}

/** Safe stats for the homepage. */
export async function safeStats(): Promise<Array<{ label: string; value: number; sub: string; href: string }>> {
  if (!AUTH_ENABLED) {
    return [
      { label: "New leads", value: 0, sub: "in the last 24 hours", href: "/leads" },
      { label: "To reach out", value: 0, sub: "0 emails, 0 DMs", href: "/reach-out" },
      { label: "Follow-ups due", value: 0, sub: "today or earlier", href: "/leads?show=due" },
      { label: "Posts today", value: 0, sub: "planned, not posted yet", href: "/content" },
    ];
  }

  const newLeads = await safeLeadsCount();
  const drafts = await safeDraftsCount();
  const dms = await safeDmsCount();
  const followUps = await safeDbOperation(async () => {
    const db = await getDb();
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.leads)
      .where(sql`side = 'client' and archived = false and next_date <= ${todayIST()} and status not in ('Parked', 'Lost') and status like 'Won%'`)
      .limit(1);
    return n;
  });
  const posts = await safeDbOperation(async () => {
    const db = await getDb();
    const rows = await db
      .select({ id: schema.posts.id, hook: schema.posts.hook })
      .from(schema.posts)
      .where(sql`scheduled_for >= ${new Date(Date.now() - 86400000)} and scheduled_for < ${new Date(Date.now() + 86400000)} and status != 'Posted'`)
      .limit(5);
    return rows;
  });

  return [
    { label: "New leads", value: newLeads, sub: "in the last 24 hours", href: "/leads" },
    { label: "To reach out", value: drafts + dms, sub: `${drafts} emails, ${dms} DMs`, href: "/reach-out" },
    { label: "Follow-ups due", value: followUps ?? 0, sub: "today or earlier", href: "/leads?show=due" },
    { label: "Posts today", value: posts?.length ?? 0, sub: "planned, not posted yet", href: "/content" },
  ];
}

/** Safe due leads list. */
export async function safeDueLeads(): Promise<Array<{ id: number; name: string | null; company: string | null; nextStep: string | null; nextDate: string }>> {
  if (!AUTH_ENABLED) {
    return [];
  }
  const result = await safeDbOperation(async () => {
    const db = await getDb();
    const rows = await db
      .select({ id: schema.leads.id, name: schema.leads.name, company: schema.leads.company, nextStep: schema.leads.nextStep, nextDate: schema.leads.nextDate })
      .from(schema.leads)
      .where(sql`side = 'client' and archived = false and next_date <= ${todayIST()} and status not in ('Parked', 'Lost') and status like 'Won%'`)
      .orderBy(sql`next_date asc, score desc`)
      .limit(5);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      company: r.company,
      nextStep: r.nextStep,
      nextDate: r.nextDate ?? todayIST(),
    }));
  });
  return result ?? [];
}

/** Safe posts list. */
export async function safeTodaysPosts(): Promise<Array<{ id: number; hook: string; platform: string | null; owner: string | null; at: Date | null }>> {
  if (!AUTH_ENABLED) {
    return [];
  }
  const result = await safeDbOperation(async () => {
    const db = await getDb();
    const rows = await db
      .select({
        id: schema.posts.id,
        hook: schema.posts.hook,
        platform: schema.socialAccounts.platform,
        owner: schema.socialAccounts.owner,
        at: schema.posts.scheduledFor,
      })
      .from(schema.posts)
      .innerJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.posts.accountId))
      .where(sql`scheduled_for >= ${new Date(Date.now() - 86400000)} and scheduled_for < ${new Date(Date.now() + 86400000)} and status != 'Posted'`)
      .orderBy(sql`scheduled_for asc`)
      .limit(5);
    return rows;
  });
  return result ?? [];
}