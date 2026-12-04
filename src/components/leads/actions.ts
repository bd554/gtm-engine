"use server";

/**
 * Server actions for the Leads pages. Each one checks permission first,
 * validates and clamps its inputs, then revalidates the pages it changed.
 * New leads come from the GTM engine (post check, morning brief) or the
 * "Add lead" screenshot pop-up, not from a form here.
 */
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Lead } from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { isYmd, todayIST } from "@/lib/dates";
import { fstr, normCompany, normEmail } from "@/lib/format";
import { addLeadNote, moveByScore, setLeadStatus, suppressionReason } from "@/lib/leads";
import { gradeCode, tierFromScores } from "@/lib/score";
import { OUTBOX_TYPES, statusesFor } from "@/lib/vocab";
import type { FormResult } from "./action-form";
import { changedFields, parseId, parseLeadForm } from "./parse";
import { leadHref, SIDE_PATH, type Side } from "./side";

async function findLead(v: FormDataEntryValue | null): Promise<Lead | null> {
  const id = parseId(v);
  if (!id) return null;
  try {
    const db = await getDb();
    return (await db.query.leads.findFirst({ where: eq(schema.leads.id, id) })) ?? null;
  } catch (error) {
    console.error("findLead database error:", error);
    return null;
  }
}

function refresh(lead: Pick<Lead, "id" | "side">) {
  revalidatePath(SIDE_PATH[lead.side as Side]);
  revalidatePath(leadHref(lead));
  revalidatePath("/reach-out");
  revalidatePath("/outbound");
  revalidatePath("/");
}

/* ------------------------------------------------------------------ */
/* Edit details and next step                                          */
/* ------------------------------------------------------------------ */

export async function updateLeadAction(_prev: FormResult, fd: FormData): Promise<FormResult> {
  const user = await requirePermission("leads.edit");
  const lead = await findLead(fd.get("leadId"));
  if (!lead || lead.side !== "client") return { ok: false, message: "That lead no longer exists." };
  const parsed = parseLeadForm(fd);
  if (!parsed.ok) return { ok: false, message: parsed.error };

  const { keys, labels } = changedFields(lead, parsed.values);
  if (!keys.length) return { ok: true, tone: "info", message: "Nothing changed." };

  const patch: Record<string, unknown> = {};
  for (const k of keys) patch[k] = parsed.values[k];
  const fit = Number(parsed.values.fit ?? lead.fit);
  const signal = Number(parsed.values.signal ?? lead.signal);
  patch.score = fit + signal;

  // Before and after for each change, so the daily lead run can learn from it.
  const short = (v: unknown) => {
    const t = v === null || v === undefined || v === "" ? "(empty)" : String(v).replace(/\s+/g, " ");
    return t.length > 60 ? `${t.slice(0, 57)}…` : t;
  };
  const before = lead as unknown as Record<string, unknown>;
  const changes = keys.map((k, i) => `${labels[i]} ${short(before[k])} → ${short(parsed.values[k])}`);
  if (lead.score !== patch.score) changes.push(`grade ${gradeCode(lead.fit, lead.signal)} → ${gradeCode(fit, signal)}`);
  const why = fstr(fd.get("why")).replace(/\s+/g, " ").slice(0, 300);

  try {
    const db = await getDb();
    await db.update(schema.leads).set(patch).where(eq(schema.leads.id, lead.id));
    await db.insert(schema.leadEvents).values({
      leadId: lead.id,
      type: "edit",
      body: `Changed ${changes.join("; ")}.${why ? ` Why: ${why}` : ""}`.slice(0, 1000),
      actor: user.email,
    });
    if (fit !== lead.fit || signal !== lead.signal) await moveByScore(lead, fit, signal, user.email);
    refresh(lead);
    return { ok: true, message: `Saved. Changed ${labels.join(", ")}.` };
  } catch (error) {
    console.error("updateLeadAction database error:", error);
    return { ok: false, message: "Couldn't save. Try again." };
  }
}

/**
 * Re-rate a lead from Leads → Rejected: a new Fit
 * grade (A-D) and Intent level (1-4), sent as fit / signal 0-3, and an
 * optional reason. Logged like any score edit, so the daily lead run learns from it;
 * the grid's tier moves the lead (Hot or Warm → back to New, Grow → Accounts
 * to grow, Park → stays parked).
 */
export async function rerateLeadAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const lead = await findLead(fd.get("leadId"));
  if (!lead || lead.side !== "client") return;
  const clamp = (v: FormDataEntryValue | null, was: number) => {
    const n = Number(fstr(v));
    return Number.isInteger(n) && n >= 0 && n <= 3 ? n : was;
  };
  const fit = clamp(fd.get("fit"), lead.fit);
  const signal = clamp(fd.get("signal"), lead.signal);
  const why = fstr(fd.get("why")).replace(/\s+/g, " ").slice(0, 300);
  if (fit === lead.fit && signal === lead.signal && !why) return;
  const score = fit + signal;
  try {
    const db = await getDb();
    await db.update(schema.leads).set({ fit, signal, score }).where(eq(schema.leads.id, lead.id));
    const tier = tierFromScores(fit, signal);
    await db.insert(schema.leadEvents).values({
      leadId: lead.id,
      type: "edit",
      body: `Re-rated ${gradeCode(lead.fit, lead.signal)} → ${gradeCode(fit, signal)} (${tier}).${why ? ` Why: ${why}` : ""}`.slice(0, 1000),
      actor: user.email,
    });
    await moveByScore(lead, fit, signal, user.email);
    refresh(lead);
    revalidatePath("/leads");
  } catch (error) {
    console.error("rerateLeadAction database error:", error);
  }
}

/** The team's own name for a lead. "" goes back to the person or company name. */
export async function renameLeadAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const lead = await findLead(fd.get("leadId"));
  if (!lead) return;
  const label = fstr(fd.get("label")).replace(/\s+/g, " ").trim().slice(0, 120);
  if (label === lead.label) return;
  try {
    const db = await getDb();
    await db.update(schema.leads).set({ label }).where(eq(schema.leads.id, lead.id));
    await db.insert(schema.leadEvents).values({
      leadId: lead.id,
      type: "edit",
      body: label ? `Named "${label}" for the team.` : "Took off the team's name.",
      actor: user.email,
    });
    refresh(lead);
    revalidatePath("/leads");
  } catch (error) {
    console.error("renameLeadAction database error:", error);
  }
}

/** The next step and its date (the small form on the lead page). */
export async function setNextStepAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const lead = await findLead(fd.get("leadId"));
  if (!lead) return;
  const nextStep = fstr(fd.get("nextStep")).replace(/\s+/g, " ").slice(0, 300);
  const rawDate = fstr(fd.get("nextDate"));
  const nextDate = isYmd(rawDate) ? rawDate : null;
  if (nextStep === lead.nextStep && nextDate === lead.nextDate) return;
  try {
    const db = await getDb();
    await db.update(schema.leads).set({ nextStep, nextDate }).where(eq(schema.leads.id, lead.id));
    await db.insert(schema.leadEvents).values({
      leadId: lead.id,
      type: "edit",
      body: nextStep || nextDate ? `Next step: ${[nextStep, nextDate].filter(Boolean).join(", ")}.` : "Cleared the next step.",
      actor: user.email,
    });
    refresh(lead);
  } catch (error) {
    console.error("setNextStepAction database error:", error);
  }
}

/* ------------------------------------------------------------------ */
/* Status, notes, archive, never email                                 */
/* ------------------------------------------------------------------ */

export async function setStatusAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const lead = await findLead(fd.get("leadId"));
  if (!lead) return;
  const status = fstr(fd.get("quick")) || fstr(fd.get("status"));
  const note = fstr(fd.get("note")).slice(0, 2000);
  if (!statusesFor(lead.side as Side).includes(status)) return;
  try {
    if (status === lead.status) {
      if (note) await addLeadNote(lead.id, note, user.email);
    } else {
      await setLeadStatus(lead.id, status, user.email, note);
    }
    refresh(lead);
  } catch (error) {
    console.error("setStatusAction database error:", error);
  }
}

export async function addNoteAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const lead = await findLead(fd.get("leadId"));
  const raw = fd.get("body");
  const body = (typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "").slice(0, 5000);
  if (!lead || !body) return;
  try {
    await addLeadNote(lead.id, body, user.email);
    refresh(lead);
  } catch (error) {
    console.error("addNoteAction database error:", error);
  }
}

export async function toggleArchiveAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const lead = await findLead(fd.get("leadId"));
  if (!lead) return;
  const archived = !lead.archived;
  try {
    const db = await getDb();
    await db.update(schema.leads).set({ archived }).where(eq(schema.leads.id, lead.id));
    await addLeadNote(lead.id, archived ? "Archived." : "Back from the archive.", user.email);
    refresh(lead);
  } catch (error) {
    console.error("toggleArchiveAction database error:", error);
  }
}

export async function suppressLeadAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const lead = await findLead(fd.get("leadId"));
  if (!lead) return;
  const email = normEmail(lead.email);
  const company = normCompany(lead.company);
  const entry = email ? { kind: "email", value: email } : company ? { kind: "company", value: company } : null;
  if (!entry) return;
  const note = fstr(fd.get("note")).slice(0, 300) || `From lead #${lead.id}`;

  try {
    const db = await getDb();
    await db.insert(schema.suppression).values({ ...entry, reason: "Manual", note }).onConflictDoNothing();
    await addLeadNote(lead.id, `Added to the never-email list (${entry.kind}: ${entry.value}).`, user.email);
    refresh(lead);
    revalidatePath("/leads/never-email");
  } catch (error) {
    console.error("suppressLeadAction database error:", error);
  }
}

/* ------------------------------------------------------------------ */
/* Draft an email (saved to Reach out → Email; sent only from there)   */
/* ------------------------------------------------------------------ */

export async function draftEmailAction(_prev: FormResult, fd: FormData): Promise<FormResult> {
  const user = await requirePermission("outbox.send");
  const lead = await findLead(fd.get("leadId"));
  if (!lead) return { ok: false, message: "That lead no longer exists." };

  const typeRaw = fstr(fd.get("type"));
  const type = (OUTBOX_TYPES as readonly string[]).includes(typeRaw) ? typeRaw : "First email";
  const to = normEmail(fstr(fd.get("to")));
  const subject = fstr(fd.get("subject")).replace(/\s+/g, " ").slice(0, 200);
  const rawBody = fd.get("body");
  const body = (typeof rawBody === "string" ? rawBody.replace(/\r\n/g, "\n").trim() : "").slice(0, 20_000);

  if (!to) return { ok: false, message: "Add an email address to send to." };
  if (!subject) return { ok: false, message: "Add a subject." };
  if (!body) return { ok: false, message: "Write the email first." };

  const blocked = await suppressionReason({ email: to, company: lead.company });
  if (blocked) return { ok: false, tone: "bad", message: `No draft saved. On the never-email list: ${blocked}.` };

  const sameAsLead = to === normEmail(lead.email);
  const emailStatus = sameAsLead && lead.emailStatus !== "None" ? lead.emailStatus : "Unverified";

  try {
    const db = await getDb();
    await db.insert(schema.outbox).values({
      leadId: lead.id,
      side: lead.side,
      name: lead.name,
      company: lead.company,
      toEmail: to,
      emailStatus,
      type,
      subject,
      body,
      status: "Drafted",
      draftedOn: todayIST(),
      notes: `Drafted by ${user.email}`,
    });
    refresh(lead);
    return {
      ok: true,
      message: `Draft saved${emailStatus !== "Verified" ? ` (the address is ${emailStatus.toLowerCase()}, so check it before sending)` : ""}. Nothing is sent until you press Send in Reach out.`,
      link: { href: "/reach-out", label: "Open Reach out" },
    };
  } catch (error) {
    console.error("draftEmailAction database error:", error);
    return { ok: false, message: "Couldn't save draft. Try again." };
  }
}