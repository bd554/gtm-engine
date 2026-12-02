/**
 * Marks Gmail sends by themselves, every hour. For every draft someone opened in
 * their connected Gmail, look at the draft's thread: once it holds a sent
 * message, record the email as sent by that person, at the time Gmail sent it.
 *
 * Runs in the hourly listener run (/api/cron/listeners) and, at most every
 * two minutes, after Reach out opens. Reads labels only, never a body.
 */
import "server-only";
import { after } from "next/server";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { gmailConfigured, noteGmailCheck, threadSent } from "./gmail";
import { recordSent } from "./outreach";
import { gmailBody, senderFor, type Sender } from "./sender";

export type GmailSync = { checked: number; marked: number; errors: string[] };

export async function syncGmailSends({ max = 40, budgetMs = 15_000 }: { max?: number; budgetMs?: number } = {}): Promise<GmailSync> {
  const out: GmailSync = { checked: 0, marked: 0, errors: [] };
  if (!gmailConfigured()) return out;
  const db = await getDb();
  const O = schema.outbox;
  const rows = await db
    .select()
    .from(O)
    .where(and(eq(O.status, "Drafted"), isNotNull(O.gmailThreadId), isNotNull(O.gmailOpenedBy)))
    .orderBy(asc(O.gmailOpenedAt))
    .limit(max);
  const started = Date.now();
  const senders = new Map<string, Sender>();
  const checked = new Map<string, string | null>();
  for (const item of rows) {
    if (Date.now() - started > budgetMs) break;
    const by = item.gmailOpenedBy as string;
    const sender = senders.get(by) ?? (await senderFor(by));
    senders.set(by, sender);
    const r = await threadSent(sender.address, item.gmailThreadId as string);
    out.checked += 1;
    if (!r.ok) {
      out.errors.push(`${sender.address}: ${r.error}`);
      checked.set(sender.address, r.error);
      continue;
    }
    if (!checked.has(sender.address)) checked.set(sender.address, null);
    if (r.gone) {
      // The draft was deleted in Gmail without being sent: forget it (the "Opened in Gmail" badge stays).
      await db.update(O).set({ gmailDraftId: null, gmailThreadId: null }).where(eq(O.id, item.id));
      continue;
    }
    if (r.sent) {
      const ok = await recordSent(item, { body: gmailBody(item.body, sender), approver: by, via: "gmail", resendId: null, sentAt: r.at });
      if (ok) out.marked += 1;
    }
  }
  for (const [address, error] of checked) await noteGmailCheck(address, error);
  return out;
}

let lastSoon = 0;

/** After this response is sent, check for Gmail sends (at most every 2 minutes per server). */
export function syncGmailSoon(): void {
  if (!gmailConfigured() || Date.now() - lastSoon < 120_000) return;
  lastSoon = Date.now();
  after(async () => {
    await syncGmailSends({ max: 20, budgetMs: 8_000 }).catch((err) => console.error("[gmail-sync]", err));
  });
}
