"use server";

import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { clampInt, fstr, optInt } from "@/lib/format";
import { CHANNEL_DIRECTIONS, CHANNEL_SIDES, CHANNEL_STATUSES, LEAD_QUALITY } from "@/lib/vocab";
import type { ActionResult } from "@/components/admin/types";

function pick<T extends string>(v: string, list: readonly T[], fallback: T): T {
  return (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

/** Weekly target: blank = none, else 0-10,000. */
function target(v: FormDataEntryValue | null): number | null {
  const n = optInt(v);
  return n === null ? null : clampInt(n, 0, 10_000);
}

/**
 * Edit a channel (the Edit pop-up on Channels: status, how it works, plan of
 * action). Fields the form doesn't send (lead quality, weekly target) keep
 * their current values.
 */
export async function updateChannel(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("playbook.edit");
  const id = optInt(fd.get("id"));
  if (!id || id < 1) return { ok: false, message: "Couldn't find that channel. Reload the page." };
  try {
    const db = await getDb();
    const ch = await db.query.channels.findFirst({ where: eq(schema.channels.id, id) });
    if (!ch) return { ok: false, message: "Couldn't find that channel. Reload the page." };
    await db
      .update(schema.channels)
      .set({
        status: pick(fstr(fd.get("status")), CHANNEL_STATUSES, ch.status as (typeof CHANNEL_STATUSES)[number]),
        leadQuality: pick(fstr(fd.get("leadQuality")), LEAD_QUALITY, ch.leadQuality as (typeof LEAD_QUALITY)[number]),
        weeklyTarget: fd.has("weeklyTarget") ? target(fd.get("weeklyTarget")) : ch.weeklyTarget,
        how: fd.has("how") ? fstr(fd.get("how")).slice(0, 300) : ch.how,
        planOfAction: fd.has("planOfAction") ? fstr(fd.get("planOfAction")).slice(0, 1000) : ch.planOfAction,
        updatedBy: user.email,
      })
      .where(eq(schema.channels.id, id));
    revalidatePath("/channels");
    return { ok: true, message: `${ch.name} saved.` };
  } catch (error) {
    console.error("updateChannel database error:", error);
    return { ok: false, message: "Database unavailable. Please try again later." };
  }
}

export async function addChannel(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("playbook.edit");
  const name = fstr(fd.get("name")).replace(/\s+/g, " ").slice(0, 80);
  if (!name) return { ok: false, message: "Give the channel a name." };
  try {
    const db = await getDb();
    const same = await db.query.channels.findFirst({ where: eq(sql`lower(${schema.channels.name})`, name.toLowerCase()) });
    if (same) return { ok: false, message: `"${same.name}" is already on the list.` };
    const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${schema.channels.sortOrder}), 0)::int` }).from(schema.channels);

    await db
      .insert(schema.channels)
      .values({
        name,
        how: fstr(fd.get("how")).slice(0, 300),
        direction: pick(fstr(fd.get("direction")), CHANNEL_DIRECTIONS, "Outbound"),
        side: pick(fstr(fd.get("side")), CHANNEL_SIDES, "Both"),
        leadQuality: pick(fstr(fd.get("leadQuality")), LEAD_QUALITY, "Medium"),
        status: pick(fstr(fd.get("status")), CHANNEL_STATUSES, "Not started"),
        weeklyTarget: target(fd.get("weeklyTarget")),
        planOfAction: fstr(fd.get("planOfAction")).slice(0, 1000),
        sortOrder: max + 1,
        updatedBy: user.email,
      })
      .onConflictDoNothing();
    revalidatePath("/channels");
    revalidatePath("/outbound");
    revalidatePath("/inbound");
    return { ok: true, message: `Added ${name}. Leads whose source is "${name}" count towards it.` };
  } catch (error) {
    console.error("addChannel database error:", error);
    return { ok: false, message: "Database unavailable. Please try again later." };
  }
}
