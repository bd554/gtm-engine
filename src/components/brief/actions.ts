"use server";

/**
 * Status buttons for people and videos (Today, the brief for a day,
 * Networking). A person or video picked in a brief may not be in its table yet
 * (an older brief, or ingest skipped it): then the row is created from the
 * brief itself, looked up by date and position, so no client data is trusted.
 */
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { readBrief } from "@/lib/brief-types";
import { isYmd } from "@/lib/dates";
import { clampInt, fstr, optInt, toHref } from "@/lib/format";
import { FOUNDER_STATUSES, VIDEO_STATUSES } from "@/lib/vocab";
import { founderKey } from "./keys";

function revalidateBriefPages() {
  revalidatePath("/");
  revalidatePath("/brief");
  revalidatePath("/brief/[date]", "page");
  revalidatePath("/networking");
}

async function briefContent(date: string) {
  try {
    const db = await getDb();
    const row = await db.query.briefs.findFirst({ where: eq(schema.briefs.date, date) });
    return row ? readBrief(row.content) : null;
  } catch (error) {
    console.error("briefContent database error:", error);
    return null;
  }
}

export async function setFounderStatus(formData: FormData): Promise<void> {
  const user = await requirePermission("brief.view");
  const status = fstr(formData.get("status"));
  if (!(FOUNDER_STATUSES as readonly string[]).includes(status)) return;
  const id = optInt(formData.get("id"));

  if (id && id > 0) {
    try {
      const db = await getDb();
      await db.update(schema.founders).set({ status, updatedBy: user.email }).where(eq(schema.founders.id, id));
    } catch (error) {
      console.error("setFounderStatus database error:", error);
    }
  } else {
    const date = fstr(formData.get("date"));
    if (!isYmd(date)) return;
    const index = clampInt(formData.get("index"), 0, 50, -1);
    const content = await briefContent(date);
    const f = content?.founders[index];
    if (!f) return;
    try {
      const db = await getDb();
      await db
        .insert(schema.founders)
        .values({
          name: f.name,
          company: f.company,
          role: f.role,
          linkedinUrl: toHref(f.linkedinUrl),
          location: f.location,
          why: f.why,
          note: f.note,
          briefDate: date,
          status,
          dedupeKey: founderKey(f),
          addedBy: "claude",
          updatedBy: user.email,
        })
        .onConflictDoUpdate({ target: schema.founders.dedupeKey, set: { status, updatedBy: user.email } });
    } catch (error) {
      console.error("setFounderStatus database error (insert):", error);
    }
  }
  revalidateBriefPages();
}

export async function setVideoStatus(formData: FormData): Promise<void> {
  const user = await requirePermission("brief.view");
  const status = fstr(formData.get("status"));
  if (!(VIDEO_STATUSES as readonly string[]).includes(status)) return;
  const id = optInt(formData.get("id"));

  if (id && id > 0) {
    try {
      const db = await getDb();
      await db.update(schema.videos).set({ status, updatedBy: user.email }).where(eq(schema.videos.id, id));
    } catch (error) {
      console.error("setVideoStatus database error:", error);
    }
  } else {
    const date = fstr(formData.get("date"));
    if (!isYmd(date)) return;
    const index = clampInt(formData.get("index"), 0, 50, -1);
    const content = await briefContent(date);
    const v = content?.videos[index];
    if (!v || !v.url) return;
    try {
      const db = await getDb();
      await db
        .insert(schema.videos)
        .values({
          url: v.url,
          title: v.title,
          channelName: v.channel,
          durationMin: v.durationMin ?? null,
          why: v.why,
          topic: v.topic,
          briefDate: date,
          status,
          updatedBy: user.email,
        })
        .onConflictDoUpdate({ target: schema.videos.url, set: { status, updatedBy: user.email } });
    } catch (error) {
      console.error("setVideoStatus database error (insert):", error);
    }
  }
  revalidateBriefPages();
}