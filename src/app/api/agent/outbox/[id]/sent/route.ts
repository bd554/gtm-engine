/**
 * POST /api/agent/outbox/:id/sent — a draft someone opened in Gmail did go out
 * (Claude saw it in Gmail Sent, or the person replied), but nobody clicked
 * "I sent it". Records it exactly as "I sent it" would, as the person who
 * opened it in Gmail: Sent, lead Contacted, follow-up dates, timeline.
 * Only for drafts opened in Gmail. Nothing is sent. Safe to repeat.
 * Body (optional): {note?: string}, added to the lead's timeline.
 * Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkIngestKey } from "@/lib/api-auth";
import { addLeadNote } from "@/lib/leads";
import { markSentFromGmail } from "@/lib/outreach";

export const dynamic = "force-dynamic";

const Body = z.object({ note: z.string().trim().max(2000).optional() }).catch({});

export async function POST(req: Request, ctx: RouteContext<"/api/agent/outbox/[id]/sent">) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Outbox id must be a positive whole number." }, { status: 400 });
  const note = Body.parse(await req.json().catch(() => ({}))).note;

  const db = await getDb();
  const item = await db.query.outbox.findFirst({ where: eq(schema.outbox.id, id) });
  if (!item) return NextResponse.json({ error: `There is no Outbox email #${id}.` }, { status: 404 });
  if (item.status !== "Drafted") return NextResponse.json({ ok: true, outboxId: id, status: item.status, alreadyHandled: true });
  if (!item.gmailOpenedAt || !item.gmailOpenedBy) {
    return NextResponse.json({ error: `Outbox email #${id} was never opened in Gmail, so it can't have gone out from there.` }, { status: 409 });
  }
  const out = await markSentFromGmail(item, item.gmailOpenedBy);
  if (out.ok && note && item.leadId) await addLeadNote(item.leadId, note, "claude");
  return NextResponse.json({ ok: out.ok, outboxId: id, status: out.ok ? "Sent" : item.status, sentBy: item.gmailOpenedBy, message: out.message });
}
