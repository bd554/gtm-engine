"use server";

/**
 * The never-email list and the contacted (never-pitch-twice) log, moved from
 * the old /contacted page. The never-email list lives at /leads/never-email.
 * addContacted and updateOutcome have no screen of their own any more ("Done"
 * on a lead writes the contacted row); they stay here for whichever page wants them.
 */
import { revalidatePath } from "next/cache";
import { and, eq, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { isYmd, todayIST } from "@/lib/dates";
import { bareDomain, fstr, normCompany, normEmail, optInt } from "@/lib/format";
import { CONTACT_CHANNELS, CONTACT_OUTCOMES, SUPPRESSION_REASONS } from "@/lib/vocab";
import type { FormResult } from "./action-form";

const SUPPRESSION_KINDS = ["email", "domain", "company"] as const;

function pick<T extends string>(v: string, list: readonly T[]): T | null {
  return (list as readonly string[]).includes(v) ? (v as T) : null;
}

function refresh() {
  revalidatePath("/leads/never-email");
  revalidatePath("/reach-out");
  revalidatePath("/leads");
}

/** Log a contact made outside the GTM engine (a DM, a call), linked to its lead when there is one. */
export async function addContacted(_prev: FormResult, fd: FormData): Promise<FormResult> {
  await requirePermission("leads.edit");
  const side = fstr(fd.get("side")) === "freelancer" ? "freelancer" : "client";
  const company = fstr(fd.get("company")).slice(0, 200);
  const website = fstr(fd.get("website")).slice(0, 300);
  const person = fstr(fd.get("person")).slice(0, 200);
  const emailRaw = fstr(fd.get("email")).slice(0, 200);
  const email = normEmail(emailRaw);
  const notes = fstr(fd.get("notes")).slice(0, 2000);
  const contactedOnRaw = fstr(fd.get("contactedOn"));
  const channel = pick(fstr(fd.get("channel")), CONTACT_CHANNELS);
  const outcome = pick(fstr(fd.get("outcome")), CONTACT_OUTCOMES) ?? "No reply";

  if (!company && !person && !email) return { ok: false, message: "Add at least a company, a person or an email." };
  if (emailRaw && !email) return { ok: false, message: "That email doesn't look right." };
  if (!channel) return { ok: false, message: "Pick the channel you used." };
  const contactedOn = isYmd(contactedOnRaw) ? contactedOnRaw : todayIST();
  if (contactedOn > todayIST()) return { ok: false, message: "The date can't be in the future." };

  const db = await getDb();
  const lead = await db.query.leads.findFirst({
    where: and(
      eq(schema.leads.side, side),
      or(
        email ? eq(schema.leads.email, email) : undefined,
        company && side === "client" ? eq(sql`lower(${schema.leads.company})`, company.toLowerCase()) : undefined,
      ) ?? sql`false`,
    ),
  });

  await db.insert(schema.contacted).values({ side, company, website, person, email, contactedOn, channel, outcome, notes, leadId: lead?.id ?? null });
  refresh();
  const who = person || company || email;
  return { ok: true, message: lead ? `Added ${who}, linked to lead #${lead.id}.` : `Added ${who}.` };
}

export async function updateOutcome(fd: FormData): Promise<void> {
  await requirePermission("leads.edit");
  const id = optInt(fd.get("id"));
  const outcome = pick(fstr(fd.get("outcome")), CONTACT_OUTCOMES);
  if (id && id > 0 && outcome) {
    const db = await getDb();
    await db.update(schema.contacted).set({ outcome }).where(eq(schema.contacted.id, id));
  }
  refresh();
}

export async function addSuppression(_prev: FormResult, fd: FormData): Promise<FormResult> {
  await requirePermission("leads.edit");
  const kind = pick(fstr(fd.get("kind")), SUPPRESSION_KINDS);
  const raw = fstr(fd.get("value")).slice(0, 300);
  const reason = pick(fstr(fd.get("reason")), SUPPRESSION_REASONS) ?? "Manual";
  const note = fstr(fd.get("note")).slice(0, 500);
  if (!kind) return { ok: false, message: "Pick email, website or company." };
  if (!raw) return { ok: false, message: "Type the email, website or company to block." };

  const value = kind === "email" ? normEmail(raw) : kind === "domain" ? bareDomain(raw) : normCompany(raw);
  if (!value) {
    return {
      ok: false,
      message: kind === "email" ? "That email doesn't look right." : kind === "domain" ? "That website doesn't look right (e.g. example.com)." : "Type a company name.",
    };
  }
  const db = await getDb();
  const added = await db.insert(schema.suppression).values({ kind, value, reason, note }).onConflictDoNothing().returning({ id: schema.suppression.id });
  refresh();
  return added.length ? { ok: true, message: `${value} is on the never-email list.` } : { ok: false, tone: "warn", message: `${value} is already on the list.` };
}

/** Admins only: allow emails to someone again. */
export async function removeSuppression(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  if (user.role !== "admin") return;
  const id = optInt(fd.get("id"));
  if (id && id > 0) {
    const db = await getDb();
    await db.delete(schema.suppression).where(eq(schema.suppression.id, id));
  }
  refresh();
}
