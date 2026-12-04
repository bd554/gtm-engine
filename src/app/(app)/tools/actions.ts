"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { optInt } from "@/lib/format";
import type { ActionResult } from "@/components/admin/types";

/**
 * Delete one usage entry (a wrong or duplicate log), from the confirm pop-up on
 * Tools & credits. Claude logs usage itself through /api/ingest/tool-usage;
 * there is no hand logging any more.
 */
export async function deleteUsage(formData: FormData): Promise<ActionResult> {
  const user = await requirePermission("playbook.edit");
  const id = optInt(formData.get("id"));
  if (!id || id < 1) return { ok: false, message: "Couldn't find that entry. Reload the page." };
  try {
    const db = await getDb();
    const gone = await db.delete(schema.toolUsage).where(eq(schema.toolUsage.id, id)).returning({ id: schema.toolUsage.id });
    revalidatePath("/tools");
    if (!gone.length) return { ok: false, message: "That entry was already deleted. Reload the page." };
    return { ok: true, message: "Deleted." };
  } catch (error) {
    console.error("deleteUsage database error:", error);
    return { ok: false, message: "Database unavailable. Please try again later." };
  }
}
