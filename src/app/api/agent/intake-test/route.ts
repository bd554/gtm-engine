/**
 * POST /api/agent/intake-test: a dry run of the screenshot reading behind
 * "Add lead", "Add person" and the weekly review, for checking Claude reads
 * screenshots right. Nothing is saved (the Claude cost is logged).
 *
 * multipart/form-data: kind = "lead" | "person" | "analytics", images = one or more image files, note = optional text.
 * Auth: INGEST_API_KEY as a Bearer token.
 */
import { NextResponse } from "next/server";
import { checkIngestKey } from "@/lib/api-auth";
import type { ImageInput } from "@/lib/ai";
import { estimateCostUsd } from "@/lib/ai";
import { env } from "@/lib/env";
import { readAnalyticsShot, readLeadShots, readPersonShots, sniffImage } from "@/lib/intake";
import { aiBudget, budgetMessage } from "@/lib/ai-budget";
import { getDb, schema } from "@/db";
import { todayIST } from "@/lib/dates";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  const spend = await aiBudget();
  if (spend.over) return NextResponse.json({ ok: false, error: budgetMessage(spend) }, { status: 429 });
  const fd = await req.formData();
  const kind = String(fd.get("kind") ?? "lead");
  const note = String(fd.get("note") ?? "").slice(0, 1000);
  const images: ImageInput[] = [];
  for (const f of fd.getAll("images").slice(0, 4)) {
    if (!(f instanceof File) || !f.size || f.size > 5 * 1024 * 1024) continue;
    const data = Buffer.from(await f.arrayBuffer());
    const mediaType = sniffImage(data);
    if (mediaType) images.push({ data, mediaType });
  }
  if (!images.length) return NextResponse.json({ ok: false, error: "Send at least one JPG, PNG or WebP image as `images`." }, { status: 400 });
  const res = kind === "person" ? await readPersonShots(images, note) : kind === "analytics" ? await readAnalyticsShot(images[0]) : await readLeadShots(images, note);
  if (res.usage) {
    const db = await getDb();
    await db.insert(schema.toolUsage).values({
      date: todayIST(),
      tool: "anthropic",
      used: Math.round(estimateCostUsd(res.usage.inputTokens, res.usage.outputTokens, env.replyModel) * 10_000) / 10_000,
      notes: `intake test (${kind}): ${res.usage.inputTokens} in / ${res.usage.outputTokens} out tokens`,
      createdBy: "intake-test",
    });
  }
  return NextResponse.json(res.ok ? { ok: true, kind, reading: res.value, usage: res.usage } : { ok: false, kind, error: res.error }, { status: res.ok ? 200 : 502 });
}
