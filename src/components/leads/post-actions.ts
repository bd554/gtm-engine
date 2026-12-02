"use server";

/**
 * "Posts checked" actions (moved from the old /signals page): make a lead from
 * a post by hand, drop it, send a dropped one back to be checked again, ask
 * Claude to check the waiting ones now, or add a post by its link.
 */
import { firstOf } from "@/lib/people";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { runCuration, type CurationResult } from "@/lib/curate";
import { toYmd } from "@/lib/dates";
import { clampInt, fstr, toHref } from "@/lib/format";
import { addLead } from "@/lib/leads";
import { DOMAINS, SIGNAL_PLATFORMS } from "@/lib/vocab";
import type { FormResult } from "./action-form";
import { parseId } from "./parse";
import { SIGNAL_SOURCE_CHANNEL } from "./side";

const OPEN = ["new", "error"];

function refreshAll() {
  revalidatePath("/leads");
  revalidatePath("/");
}

function textOf(v: FormDataEntryValue | null, max: number): string {
  return (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "").slice(0, max);
}

/** "Make a lead" on a waiting post, or on one the post check rejected (the Rejected tab). */
export async function signalToLeadAction(_prev: FormResult, fd: FormData): Promise<FormResult> {
  const user = await requirePermission("leads.edit");
  const id = parseId(fd.get("signalId"));
  if (!id) return { ok: false, message: "Something was missing from the form. Reload and try again." };

  const db = await getDb();
  const sig = await db.query.signals.findFirst({ where: eq(schema.signals.id, id) });
  if (!sig) return { ok: false, message: "That post is no longer here." };
  const rescued = sig.status === "rejected";
  if (!OPEN.includes(sig.status) && !rescued) return { ok: false, tone: "warn", message: "This post has already been decided. Reload to see it." };

  const domainRaw = fstr(fd.get("domain"));
  const signalText = [sig.title, sig.text].filter(Boolean).join("\n\n");
  const res = await addLead(
    {
      side: "client",
      name: fstr(fd.get("name")).slice(0, 200),
      company: fstr(fd.get("company")).slice(0, 200),
      city: fstr(fd.get("city")).slice(0, 100),
      domain: (DOMAINS as readonly string[]).includes(domainRaw) ? domainRaw : "",
      fit: clampInt(fstr(fd.get("fit")), 0, 3, 0),
      signal: clampInt(fstr(fd.get("signal")), 0, 3, 0),
      source: SIGNAL_SOURCE_CHANNEL[sig.source] ?? "Other",
      signalType: sig.source === "crustdata" || sig.source === "theirstack" ? "Job post" : sig.source === "news" ? "Funding" : sig.source === "research" ? "Visible gap" : "Public ask",
      signalLink: toHref(sig.url),
      signalText,
      signalDate: sig.postedAt ? toYmd(sig.postedAt) : null,
      notes: textOf(fd.get("notes"), 2000),
      addedBy: "manual",
    },
    user.email,
    { allowContacted: fd.get("allowContacted") === "on" },
  );

  if (res.status === "created" || res.status === "duplicate") {
    const leadId = res.status === "created" ? res.lead.id : res.leadId;
    await db
      .update(schema.signals)
      .set({
        status: res.status === "created" ? "lead" : "duplicate",
        leadId,
        processedAt: new Date(),
        // A rescued post keeps the post check's reason, so the lessons loop can learn from it.
        verdict:
          res.status === "created"
            ? `Made a lead by ${firstOf(user.name, user.email)}.${rescued ? ` The post check had rejected it: ${sig.verdict || "no reason given"}`.slice(0, 600) : ""}`
            : res.reason,
      })
      .where(eq(schema.signals.id, sig.id));
    refreshAll();
    const tab = rescued ? "rejected" : "posts";
    redirect(res.status === "created" ? `/leads?tab=${tab}&added=${leadId}` : `/leads?tab=${tab}&dup=${leadId}`);
  }
  if (res.status === "already_contacted") {
    return {
      ok: false,
      tone: "warn",
      message: `${res.reason}. We never pitch the same person twice, so tick “Add anyway” only if this is a genuinely new conversation.`,
      retry: { name: "allowContacted", label: "Add anyway" },
    };
  }
  if (res.status === "suppressed") return { ok: false, tone: "bad", message: `Not added. ${res.reason}. Drop this post instead.` };
  return { ok: false, tone: "bad", message: res.reason };
}

/** "Drop": not a lead, with a reason. */
export async function rejectSignalAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const id = parseId(fd.get("signalId"));
  if (!id) return;
  // Say who dropped it, so the team can see (the post check's own drops have no name).
  const typed = fstr(fd.get("reason")).replace(/\s+/g, " ").slice(0, 280);
  const reason = `${typed || fstr(fd.get("preset")).slice(0, 60) || "Not a fit."} (dropped by ${firstOf(user.name, user.email)})`;
  const db = await getDb();
  await db
    .update(schema.signals)
    .set({ status: "rejected", verdict: reason, processedAt: new Date() })
    .where(and(eq(schema.signals.id, id), inArray(schema.signals.status, OPEN)));
  refreshAll();
}

/** Undo a drop: the post goes back to Waiting, and the next check looks at it again. */
export async function reopenSignalAction(fd: FormData): Promise<void> {
  await requirePermission("leads.edit");
  const id = parseId(fd.get("signalId"));
  if (!id) return;
  const db = await getDb();
  await db
    .update(schema.signals)
    .set({ status: "new", verdict: "", processedAt: null })
    .where(and(eq(schema.signals.id, id), eq(schema.signals.status, "rejected")));
  refreshAll();
}

/** "Check waiting posts now": the same check the hourly run does. */
export async function curateAction(_prev: FormResult, fd: FormData): Promise<FormResult> {
  const user = await requirePermission("leads.edit");
  void fd;
  let r: CurationResult;
  try {
    r = await runCuration({ limit: 25, actor: user.email });
  } catch (err) {
    console.error("[posts] check failed:", err);
    return { ok: false, tone: "bad", message: "The check stopped with an error. Try again later, or make leads by hand." };
  }
  refreshAll();
  if (r.skippedReason) return { ok: false, tone: "warn", message: `Nothing checked. ${r.skippedReason.replace(/([^.!?])$/, "$1.")}` };
  if (!r.processed) return { ok: true, tone: "info", message: "Nothing waiting to check." };
  const parts = [`${r.leads} new ${r.leads === 1 ? "lead" : "leads"}`, `${r.rejected} dropped`, `${r.duplicates} already leads`];
  if (r.errors) parts.push(`${r.errors} ${r.errors === 1 ? "error" : "errors"}`);
  return { ok: true, message: `Checked ${r.processed} ${r.processed === 1 ? "post" : "posts"}: ${parts.join(", ")}.` };
}

function guessPlatform(url: string): string {
  const host = url.replace(/^https?:\/\//i, "").split(/[/?#]/)[0]?.toLowerCase() ?? "";
  if (/(^|\.)linkedin\.com$/.test(host)) return "linkedin";
  if (/(^|\.)reddit\.com$/.test(host)) return "reddit";
  if (/(^|\.)(x|twitter)\.com$/.test(host)) return "x";
  if (host === "news.ycombinator.com") return "hn";
  return host ? "web" : "other";
}

/** "Add a post by link": it waits with the others for the next check. */
export async function addSignalAction(_prev: FormResult, fd: FormData): Promise<FormResult> {
  await requirePermission("leads.edit");
  const rawUrl = fstr(fd.get("url"));
  const url = toHref(rawUrl).slice(0, 1000);
  if (rawUrl && !url) return { ok: false, message: "That link doesn't look right. Paste the full address of the post." };
  const text = textOf(fd.get("text"), 8000);
  if (!url && !text) return { ok: false, message: "Add the link to the post, or paste its text." };
  const platformRaw = fstr(fd.get("platform"));
  const platform = (SIGNAL_PLATFORMS as readonly string[]).includes(platformRaw) ? platformRaw : guessPlatform(url);
  const author = fstr(fd.get("author")).slice(0, 200);

  const db = await getDb();
  const inserted = await db
    .insert(schema.signals)
    .values({
      source: "manual",
      platform,
      externalId: url || `manual-${randomUUID()}`,
      url,
      author,
      text,
      query: "Added by hand",
      status: "new",
    })
    .onConflictDoNothing()
    .returning({ id: schema.signals.id });
  if (!inserted.length) return { ok: false, tone: "warn", message: "That link is already here." };
  refreshAll();
  return { ok: true, message: "Added. It waits with the others for the next check." };
}
