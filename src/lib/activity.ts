import "server-only";
/**
 * Team activity: what happened lately and who did it (people, Claude, the GTM
 * engine). Read from the lead timeline and from posts that went live, so
 * nothing extra has to be recorded.
 */
import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { business } from "@/config/business";
import { getDb, schema } from "@/db";
import { PLATFORM_SHORT, ownerLabel } from "@/lib/owners";
import { actorOf, teammates, type Teammate } from "@/lib/people";

export type ActivityItem = {
  key: string;
  at: Date;
  who: string;
  bot: boolean;
  /** Plain sentence after the name: "moved Kesari Threads to Contacted". */
  did: string;
  /** Short quote under the line (a note, a hook). */
  quote?: string;
  href?: string;
};

const SHOWN_TYPES = ["created", "status", "note", "email_sent", "reply", "call", "owner"];

function leadLabel(name: string | null, company: string | null): string {
  const n = (name ?? "").trim();
  const c = (company ?? "").trim();
  return n && c ? `${n} (${c})` : n || c || "a lead";
}

function clip(s: string, n = 90): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

export async function recentActivity({ days = 7, limit = 10, team }: { days?: number; limit?: number; team?: Teammate[] } = {}): Promise<ActivityItem[]> {
  const db = await getDb();
  const since = new Date(Date.now() - days * 86_400_000);
  const people = team ?? (await teammates());
  const [events, posted] = await Promise.all([
    db
      .select({
        id: schema.leadEvents.id,
        leadId: schema.leadEvents.leadId,
        type: schema.leadEvents.type,
        toStatus: schema.leadEvents.toStatus,
        body: schema.leadEvents.body,
        actor: schema.leadEvents.actor,
        at: schema.leadEvents.createdAt,
        name: schema.leads.name,
        company: schema.leads.company,
        side: schema.leads.side,
      })
      .from(schema.leadEvents)
      .innerJoin(schema.leads, eq(schema.leads.id, schema.leadEvents.leadId))
      .where(and(gte(schema.leadEvents.createdAt, since), inArray(schema.leadEvents.type, SHOWN_TYPES), eq(schema.leads.side, "client")))
      .orderBy(desc(schema.leadEvents.createdAt))
      .limit(limit * 3),
    db
      .select({
        id: schema.posts.id,
        hook: schema.posts.hook,
        postedAt: schema.posts.postedAt,
        createdBy: schema.posts.createdBy,
        platform: schema.socialAccounts.platform,
        owner: schema.socialAccounts.owner,
      })
      .from(schema.posts)
      .innerJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.posts.accountId))
      .where(and(isNotNull(schema.posts.postedAt), gte(schema.posts.postedAt, since)))
      .orderBy(desc(schema.posts.postedAt))
      .limit(limit),
  ]);

  const items: ActivityItem[] = [];
  for (const e of events) {
    const who = actorOf(e.actor, people);
    const lead = leadLabel(e.name, e.company);
    const href = `/leads/${e.leadId}`;
    const base = { key: `e${e.id}`, at: e.at, who: who.name, bot: who.bot, href };
    switch (e.type) {
      case "created":
        items.push({ ...base, did: who.bot ? `found ${lead}` : `added ${lead}` });
        break;
      case "status":
        if (e.toStatus) items.push({ ...base, did: `moved ${lead} to ${e.toStatus}` });
        break;
      case "note": {
        // Claude's own bookkeeping notes are noise here; people's notes are not.
        if (who.bot) break;
        const how = /^Reach out by:\s*(.+?)\.?$/i.exec(e.body.trim());
        if (how) items.push({ ...base, did: `will reach ${lead} by ${how[1]}` });
        else if (/^Archived\.?$/i.test(e.body.trim())) items.push({ ...base, did: `archived ${lead}` });
        else if (/^(Unarchived|Back from the archive)\.?$/i.test(e.body.trim())) items.push({ ...base, did: `brought back ${lead}` });
        else items.push({ ...base, did: `added a note on ${lead}`, quote: clip(e.body) });
        break;
      }
      case "email_sent":
        items.push({ ...base, did: `emailed ${lead}` });
        break;
      case "reply":
        items.push({ ...base, who: lead, bot: false, did: "replied", quote: clip(e.body) });
        break;
      case "call":
        items.push({ ...base, did: `logged a call with ${lead}` });
        break;
      case "owner": {
        const to = /^Owner:\s*(.+?)\.?$/i.exec(e.body.trim())?.[1] ?? "";
        if (!to) items.push({ ...base, did: `cleared the owner of ${lead}` });
        else if (to.toLowerCase() === who.name.toLowerCase()) items.push({ ...base, did: `took ${lead}` });
        else items.push({ ...base, did: `gave ${lead} to ${to}` });
        break;
      }
    }
  }
  for (const p of posted) {
    if (!p.postedAt) continue;
    const who = p.owner === "company" ? actorOf(p.createdBy, people) : { name: ownerLabel(p.owner), bot: false };
    const where = PLATFORM_SHORT[p.platform] ?? p.platform;
    items.push({
      key: `p${p.id}`,
      at: p.postedAt,
      who: who.name,
      bot: who.bot,
      did: p.owner === "company" ? `posted on ${business.company.name}'s ${where}` : `posted on ${where}`,
      quote: clip(p.hook, 80),
      href: `/content?post=${p.id}`,
    });
  }
  return items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}
