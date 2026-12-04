"use server";

/** Reach-out tag, "Done" and owner for a lead (Leads board, lead page, Reach out → DMs). */
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth";
import { fstr } from "@/lib/format";
import { markReachedOut, REACH_OUT_METHODS, setReachOutMethod, type ReachOutMethod } from "@/lib/reach-out";
import { setLeadOwner } from "@/lib/leads";
import { heldByOther } from "@/lib/claims";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { parseId } from "./parse";

function refreshAll(leadId: number) {
  for (const p of ["/leads", `/leads/${leadId}`, "/reach-out", "/outbound"]) revalidatePath(p);
  revalidatePath("/", "layout");
}

export async function setReachOutAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const id = parseId(fd.get("leadId"));
  const method = fstr(fd.get("method")) as ReachOutMethod;
  if (!id || !REACH_OUT_METHODS.includes(method)) return;
  try {
    await setReachOutMethod(id, method, user.email);
  } catch (error) {
    console.error("setReachOutAction database error:", error);
  }
  refreshAll(id);
}

export async function markReachedOutAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const id = parseId(fd.get("leadId"));
  if (!id) return;
  // The claim lock: a teammate's lead is only marked by them, or after "Take over" (Owner on the lead page).
  let lead: typeof schema.leads.$inferSelect | null = null;
  try {
    const db = await getDb();
    const found = await db.query.leads.findFirst({ where: eq(schema.leads.id, id) });
    lead = found ?? null;
  } catch (error) {
    console.error("markReachedOutAction database error:", error);
    refreshAll(id);
    return;
  }
  if (!lead || (await heldByOther(lead, user.email))) {
    refreshAll(id);
    return;
  }
  try {
    await markReachedOut(id, user.email, fstr(fd.get("note")).slice(0, 500));
  } catch (error) {
    console.error("markReachedOutAction error:", error);
  }
  refreshAll(id);
}

/** Who's on it: "me", "" (nobody) or a teammate's user id. */
export async function setOwnerAction(fd: FormData): Promise<void> {
  const user = await requirePermission("leads.edit");
  const id = parseId(fd.get("leadId"));
  if (!id) return;
  const raw = fstr(fd.get("owner"));
  const owner = raw === "me" ? user.id : raw ? parseId(raw) : null;
  if (raw && !owner) return;
  try {
    await setLeadOwner(id, owner, user.email);
  } catch (error) {
    console.error("setOwnerAction database error:", error);
  }
  refreshAll(id);
}
