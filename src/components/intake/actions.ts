"use server";

/** Server actions behind "Add lead", "Add person" and the weekly review upload (screenshots and exports). */
import { after } from "next/server";
import { fastTrackLead } from "@/lib/fast-track";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth";
import type { ImageInput } from "@/lib/ai";
import { addLeadAnyway, addLeadFromShots, addPersonFromShots, fileAnalyticsShot, sniffImage, type LeadIntakeResult, type PersonIntakeResult, type WeeklyItem } from "@/lib/intake";
import { fileWeeklyUpload, MAX_UPLOAD_BYTES, type WeeklyFileResult } from "@/lib/weekly-review";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGES = 4;

async function readImages(fd: FormData): Promise<ImageInput[] | string> {
  const files = fd.getAll("images").filter((f): f is File => f instanceof File && f.size > 0).slice(0, MAX_IMAGES);
  const out: ImageInput[] = [];
  for (const f of files) {
    if (f.size > MAX_IMAGE_BYTES) return "One image is over 5 MB even after shrinking. Try a smaller screenshot.";
    const data = Buffer.from(await f.arrayBuffer());
    const mediaType = sniffImage(data);
    if (!mediaType) return "Use JPG, PNG or WebP screenshots.";
    out.push({ data, mediaType });
  }
  return out;
}

function note(fd: FormData): string {
  const v = fd.get("note");
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, 1000) : "";
}

export async function addLeadFromShotsAction(fd: FormData): Promise<LeadIntakeResult> {
  const user = await requirePermission("leads.edit");
  const images = await readImages(fd);
  if (typeof images === "string") return { kind: "error", message: images };
  const res = await addLeadFromShots(images, note(fd), { name: user.name, email: user.email });
  // Fast track: find the email and draft the first email right after the reply.
  if (res.kind === "lead") after(() => fastTrackLead(res.leadId, user.email).catch(() => undefined));
  for (const p of ["/leads", "/reach-out", "/outbound"]) revalidatePath(p);
  revalidatePath("/", "layout");
  return res;
}

export async function addLeadAnywayAction(signalId: number): Promise<{ ok: boolean; message: string; leadId?: number }> {
  const user = await requirePermission("leads.edit");
  if (!Number.isInteger(signalId) || signalId <= 0) return { ok: false, message: "Missing post." };
  const res = await addLeadAnyway(signalId, { name: user.name, email: user.email });
  if (res.ok) after(() => fastTrackLead(res.lead.id, user.email).catch(() => undefined));
  for (const p of ["/leads", "/reach-out", "/outbound"]) revalidatePath(p);
  return res.ok ? { ok: true, message: "Added.", leadId: res.lead.id } : { ok: false, message: res.message, leadId: res.leadId };
}

export async function addPersonFromShotsAction(fd: FormData): Promise<PersonIntakeResult> {
  const user = await requirePermission("leads.edit");
  const images = await readImages(fd);
  if (typeof images === "string") return { ok: false, message: images };
  const res = await addPersonFromShots(images, note(fd), { name: user.name, email: user.email });
  revalidatePath("/networking");
  return res;
}

/** One screenshot per call, so a 30-image review never hits the upload size limit and shows progress. */
export async function fileWeeklyShotAction(fd: FormData): Promise<WeeklyItem> {
  const user = await requirePermission("inbound.edit");
  const file = fd.get("image");
  if (!(file instanceof File) || file.size === 0) return { ok: false, line: "No image." };
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, line: `${file.name}: over 5 MB even after shrinking.` };
  try {
    return await fileAnalyticsShot(Buffer.from(await file.arrayBuffer()), file.name || "screenshot", { name: user.name, email: user.email });
  } catch (err) {
    console.error("[intake] weekly shot failed:", err);
    return { ok: false, line: `${file.name}: something went wrong while saving it.` };
  }
}

/**
 * One weekly-review file per call: a screenshot, an Excel or CSV
 * export, or a PDF. One at a time, so a big review never hits the upload size
 * limit and the list shows progress.
 */
export async function fileWeeklyFileAction(fd: FormData): Promise<WeeklyFileResult> {
  const user = await requirePermission("inbound.edit");
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, line: "No file." };
  const name = (file.name || "upload").slice(0, 200);
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, line: `${name}: over 4 MB. Export a shorter date range, or take screenshots instead.` };
  try {
    return await fileWeeklyUpload(Buffer.from(await file.arrayBuffer()), name, { name: user.name, email: user.email });
  } catch (err) {
    console.error("[intake] weekly file failed:", err);
    return { ok: false, line: `${name}: something went wrong while saving it.` };
  }
}

/** Called once after a batch, so the calendar and dashboard show the new numbers. */
export async function weeklyReviewDoneAction(): Promise<void> {
  await requirePermission("inbound.edit");
  for (const p of ["/inbound", "/content", "/"]) revalidatePath(p);
}
