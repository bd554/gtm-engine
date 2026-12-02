/**
 * POST /api/webhooks/resend — Resend tells us when a lead email bounced or was
 * marked as spam. Signed the Svix way (svix-id, svix-timestamp, svix-signature)
 * with RESEND_WEBHOOK_SECRET ("whsec_<base64>").
 *
 * - email.bounced    → Outbox "Bounced", never-email list ("Bounced"),
 *                      Contacted outcome "Bounced", lead Lost (if still early) + note.
 * - email.complained → never-email list ("Complaint"), Outbox "Opted out",
 *                      Contacted "Not interested", lead Lost (if still early) + note.
 * - email.opened     → the email's open count and times (once open tracking
 *                      is on for your sending domain); a note on the lead's
 *                      timeline the first time each email is opened.
 * Other events get a 200 and are ignored. Only emails sent from the Outbox are
 * acted on (matched by Resend's email id).
 */
import { getSetting, setSetting } from "@/lib/settings";
import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { and, eq, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "@/lib/env";
import { normEmail } from "@/lib/format";
import { addLeadNote, setLeadStatus } from "@/lib/leads";
import type { Side } from "@/lib/vocab";

export const dynamic = "force-dynamic";

const TOLERANCE_S = 5 * 60;

function verifySignature(secret: string, id: string, timestamp: string, signatureHeader: string, rawBody: string): boolean {
  const keyB64 = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let key: Buffer;
  try {
    key = Buffer.from(keyB64, "base64");
  } catch {
    return false;
  }
  if (!key.length) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest();
  for (const part of signatureHeader.split(" ")) {
    const [version, sig] = part.split(",", 2);
    if (version !== "v1" || !sig) continue;
    const given = Buffer.from(sig, "base64");
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
  }
  return false;
}

type ResendEvent = {
  type?: string;
  created_at?: string;
  data?: { email_id?: string; to?: string[] | string; bounce?: { message?: string; type?: string; subType?: string } };
};

/** Early stages, where a bounce or complaint means the lead is lost. */
const EARLY: Record<Side, string[]> = { client: ["New", "MQL", "Contacted"], freelancer: ["Found", "Contacted"] };

async function handle(kind: "bounce" | "complaint", ev: ResendEvent) {
  const emailId = ev.data?.email_id;
  if (!emailId) return { ok: true, ignored: "No email_id in the event." };
  const db = await getDb();
  const row = await db.query.outbox.findFirst({ where: eq(schema.outbox.resendId, emailId) });
  if (!row) return { ok: true, ignored: "Not an email sent from the Outbox." };

  const outboxStatus = kind === "bounce" ? "Bounced" : "Opted out";
  if (row.status === outboxStatus) return { ok: true, alreadyHandled: true, outboxId: row.id };

  const to = normEmail(row.toEmail);
  const detail =
    kind === "bounce"
      ? `Bounced${ev.data?.bounce?.type ? ` (${ev.data.bounce.type}${ev.data.bounce.subType ? `, ${ev.data.bounce.subType}` : ""})` : ""}${ev.data?.bounce?.message ? `: ${ev.data.bounce.message}` : ""}`.slice(0, 500)
      : "Marked our email as spam.";

  await db
    .update(schema.outbox)
    .set({ status: outboxStatus, ...(kind === "bounce" ? { error: detail } : {}) })
    .where(eq(schema.outbox.id, row.id));

  if (to) {
    await db
      .insert(schema.suppression)
      .values({ kind: "email", value: to, reason: kind === "bounce" ? "Bounced" : "Complaint", note: `Resend webhook, Outbox #${row.id}` })
      .onConflictDoNothing({ target: [schema.suppression.kind, schema.suppression.value] });
    await db
      .update(schema.contacted)
      .set({ outcome: kind === "bounce" ? "Bounced" : "Not interested" })
      .where(
        and(
          eq(sql`lower(${schema.contacted.email})`, to),
          kind === "bounce" ? eq(schema.contacted.outcome, "No reply") : ne(schema.contacted.outcome, "Bounced"),
        ),
      );
  }

  if (row.leadId) {
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, row.leadId) });
    if (lead) {
      const note = kind === "bounce" ? `${row.type} to ${to} bounced. ${detail}` : `${row.type} to ${to} was marked as spam. Added to the never-email list.`;
      if (kind === "bounce" && lead.email && normEmail(lead.email) === to) {
        await db.update(schema.leads).set({ emailStatus: "Invalid" }).where(eq(schema.leads.id, lead.id));
      }
      const side: Side = lead.side === "freelancer" ? "freelancer" : "client";
      if (EARLY[side].includes(lead.status)) await setLeadStatus(lead.id, "Lost", "system", note);
      else await addLeadNote(lead.id, note, "system");
    }
  }
  return { ok: true, outboxId: row.id, handled: kind };
}

/** An open: count it on the Outbox row; the first open of each email also goes on the lead's timeline. */
async function handleOpen(ev: ResendEvent) {
  const emailId = ev.data?.email_id;
  if (!emailId) return { ok: true, ignored: "No email_id in the event." };
  const db = await getDb();
  const row = await db.query.outbox.findFirst({
    where: eq(schema.outbox.resendId, emailId),
    columns: { id: true, leadId: true, type: true, subject: true, openCount: true, sentAt: true },
  });
  if (!row) return { ok: true, ignored: "Not an email sent from the Outbox." };
  const parsed = ev.created_at ? new Date(ev.created_at) : null;
  const at = parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date();
  const O = schema.outbox;
  await db
    .update(O)
    .set({
      openCount: sql`${O.openCount} + 1`,
      openedAt: sql`coalesce(${O.openedAt}, ${at.toISOString()}::timestamptz)`,
      lastOpenedAt: sql`greatest(coalesce(${O.lastOpenedAt}, ${at.toISOString()}::timestamptz), ${at.toISOString()}::timestamptz)`,
    })
    .where(eq(O.id, row.id));
  // The first open ever marks when tracking started working (from this email's send time).
  if (!(await getSetting("email.openTrackingSince"))) {
    await setSetting("email.openTrackingSince", (row.sentAt ?? at).toISOString(), "resend");
  }
  if (row.openCount === 0 && row.leadId) {
    await addLeadNote(row.leadId, `Opened the ${row.type.toLowerCase()}: "${row.subject}".`, "system");
  }
  return { ok: true, outboxId: row.id, handled: "open" };
}

export async function POST(req: Request) {
  if (!env.resendWebhookSecret) {
    return NextResponse.json({ error: "RESEND_WEBHOOK_SECRET is not set on the server." }, { status: 503 });
  }
  const id = req.headers.get("svix-id") ?? "";
  const timestamp = req.headers.get("svix-timestamp") ?? "";
  const signature = req.headers.get("svix-signature") ?? "";
  const rawBody = await req.text();

  const ts = Number(timestamp);
  if (!id || !signature || !Number.isFinite(ts)) {
    return NextResponse.json({ error: "Missing or malformed svix-id / svix-timestamp / svix-signature headers." }, { status: 401 });
  }
  if (Math.abs(Date.now() / 1000 - ts) > TOLERANCE_S) {
    return NextResponse.json({ error: "Webhook timestamp is more than 5 minutes off." }, { status: 401 });
  }
  if (!verifySignature(env.resendWebhookSecret, id, timestamp, signature, rawBody)) {
    return NextResponse.json({ error: "Bad signature." }, { status: 401 });
  }

  let ev: ResendEvent;
  try {
    ev = JSON.parse(rawBody) as ResendEvent;
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }

  try {
    if (ev.type === "email.bounced") return NextResponse.json(await handle("bounce", ev));
    if (ev.type === "email.complained") return NextResponse.json(await handle("complaint", ev));
    if (ev.type === "email.opened") return NextResponse.json(await handleOpen(ev));
    return NextResponse.json({ ok: true, ignored: ev.type ?? "unknown event" });
  } catch (err) {
    const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
    console.error("[webhooks/resend] failed:", (cause || (err instanceof Error ? err.message.split("\nparams:")[0] : "unknown")).slice(0, 200));
    // 500 makes Resend retry later.
    return NextResponse.json({ error: "Could not process the event." }, { status: 500 });
  }
}
