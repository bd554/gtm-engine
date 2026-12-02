/**
 * "Picked up, not marked". LinkedIn DMs are sent by hand
 * and stay one tap: "Done" in Reach out. When someone copied a DM (or opened
 * the post) 3 or more hours ago and the lead is still waiting, the hourly run
 * posts one Slack nudge per person, once per lead, and the morning brief lists
 * the same leads. Nothing is sent to the lead.
 */
import "server-only";
import { and, eq, gte, inArray, like, lte } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "./env";
import { postToSlack } from "./notify";
import { firstOf } from "./people";
import { TO_REACH_STATUSES } from "./reach-out";

const CLAIM_LIKE = "Picked this up to reach out by %.";
const NUDGE_NOTE = "Slack nudge: picked up for a DM, not marked as reached yet.";
/** A claim this old (hours) without Done gets a nudge; older than MAX it's left to the brief. */
const NUDGE_AFTER_H = 3;
const NUDGE_MAX_H = 30;

export type ClaimedNotMarked = { leadId: number; name: string; by: string; byName: string; method: string; at: Date };

/** Leads someone picked up for a DM 3 to 30 hours ago that are still New or MQL. */
export async function claimedNotMarked(): Promise<ClaimedNotMarked[]> {
  const db = await getDb();
  const E = schema.leadEvents;
  const L = schema.leads;
  const now = Date.now();
  const rows = await db
    .select({ leadId: E.leadId, actor: E.actor, body: E.body, at: E.createdAt, name: L.name, company: L.company, status: L.status })
    .from(E)
    .innerJoin(L, eq(L.id, E.leadId))
    .where(
      and(
        eq(E.type, "note"),
        like(E.body, CLAIM_LIKE),
        like(E.actor, "%@%"),
        lte(E.createdAt, new Date(now - NUDGE_AFTER_H * 3_600_000)),
        gte(E.createdAt, new Date(now - NUDGE_MAX_H * 3_600_000)),
        inArray(L.status, [...TO_REACH_STATUSES]),
        eq(L.archived, false),
      ),
    )
    .limit(200);
  if (!rows.length) return [];
  const users = await db.select({ email: schema.users.email, name: schema.users.name }).from(schema.users);
  const names = new Map(users.map((u) => [u.email.toLowerCase(), firstOf(u.name, u.email)]));
  const latest = new Map<number, ClaimedNotMarked>();
  for (const r of rows) {
    const prev = latest.get(r.leadId);
    if (prev && prev.at >= r.at) continue;
    latest.set(r.leadId, {
      leadId: r.leadId,
      name: r.name || r.company || `Lead #${r.leadId}`,
      by: r.actor,
      byName: names.get(r.actor.toLowerCase()) ?? firstOf("", r.actor),
      method: r.body.replace(/^Picked this up to reach out by /, "").replace(/\.$/, ""),
      at: r.at,
    });
  }
  return [...latest.values()].sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Post the Slack nudges that haven't gone out yet. Returns how many leads were nudged. */
export async function nudgeClaimedNotMarked(): Promise<number> {
  const open = await claimedNotMarked();
  if (!open.length || !env.slackWebhookUrl) return 0;
  const db = await getDb();
  const E = schema.leadEvents;
  const done = await db
    .select({ leadId: E.leadId, at: E.createdAt })
    .from(E)
    .where(and(inArray(E.leadId, open.map((o) => o.leadId)), eq(E.type, "note"), eq(E.body, NUDGE_NOTE)));
  const fresh = open.filter((o) => !done.some((d) => d.leadId === o.leadId && d.at >= o.at));
  if (!fresh.length) return 0;

  const byPerson = new Map<string, ClaimedNotMarked[]>();
  for (const o of fresh) byPerson.set(o.byName, [...(byPerson.get(o.byName) ?? []), o]);
  const link = `${env.appUrl}/reach-out?tab=dms&all=1`;
  const lines = [...byPerson].map(([who, list]) => {
    const names = list.map((l) => l.name).join(", ");
    return `• ${who}: you picked up ${list.length === 1 ? "the DM for" : `${list.length} DMs:`} ${names}, but ${list.length === 1 ? "it isn't" : "they aren't"} marked Done yet. Sent? Press Done so nobody messages them twice.`;
  });
  const ok = await postToSlack(`Picked up, not marked yet:\n${lines.join("\n")}\n<${link}|Open Reach out → DMs>`);
  if (!ok) return 0;
  await db.insert(E).values(fresh.map((o) => ({ leadId: o.leadId, type: "note", body: NUDGE_NOTE, actor: "system" })));
  return fresh.length;
}
