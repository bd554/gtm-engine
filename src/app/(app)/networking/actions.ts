"use server";

/**
 * Networking (was the founder network). Status buttons live in
 * components/brief/actions.ts (shared with the brief); people are added by the
 * morning founder brief (/api/ingest/brief) and by "Add person" (components/intake).
 */
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { fstr, optInt } from "@/lib/format";
import type { ActionResult } from "@/components/admin/types";
import { joinNotes, validAddedBy } from "./notes";

const NotesEdit = z.object({
  id: z.number().int().positive(),
  notes: z.string().transform((s) => s.trim().slice(0, 2000)),
  /** "Added from a screenshot by …": kept at the front of the notes, not edited in the pop-up. */
  addedBy: z.string().transform((s) => s.trim()),
});

/** The team's notes on a person (what you talked about, when to follow up). */
export async function saveFounderNotes(formData: FormData): Promise<ActionResult> {
  const user = await requirePermission("brief.view");
  const parsed = NotesEdit.safeParse({ id: optInt(formData.get("id")), notes: fstr(formData.get("notes")), addedBy: fstr(formData.get("addedBy")) });
  if (!parsed.success) return { ok: false, message: "Couldn't save. Reload the page and try again." };
  const { id, notes, addedBy } = parsed.data;
  try {
    const db = await getDb();
    await db
      .update(schema.founders)
      .set({ notes: joinNotes(validAddedBy(addedBy) ? addedBy : "", notes).slice(0, 2000), updatedBy: user.email })
      .where(eq(schema.founders.id, id));
    revalidatePath("/networking");
    return { ok: true, message: "Notes saved." };
  } catch (error) {
    console.error("saveFounderNotes database error:", error);
    return { ok: false, message: "Database unavailable. Please try again later." };
  }
}
