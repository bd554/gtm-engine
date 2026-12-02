/**
 * /api/agent/ayewatch — Claude manages AyeWatch through the app, with the
 * AYEWATCH_API_KEY set in the app's environment. Auth: Bearer INGEST_API_KEY.
 *
 * GET  → { connected, hookUrl, webhook, topics }  (secrets hidden)
 * POST { action: "set-webhook", url? }            point AyeWatch at /api/webhooks/ayewatch (this app's address by default)
 * POST { action: "create", topic: {...} }         create a monitor (AyeWatch's POST /topics body)
 * POST { action: "pause" | "resume", id }         stop or restart a monitor's checks (and credits)
 * POST { action: "update", id, topic: {...} }     change a monitor (AyeWatch's PUT /topics/:id body: name, source, interval...)
 *
 * Creating, resuming or changing a monitor's search spends AyeWatch credits: only with a person's go-ahead.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkIngestKey, readJson } from "@/lib/api-auth";
import { awCall, ayewatchEnabled, ayewatchHookUrl, getWebhook, listTopics, redact, setWebhook, type AwResult } from "@/lib/sources/ayewatch";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set-webhook"),
    /** Optional: another address of this app (https, ending in /api/webhooks/ayewatch). */
    url: z
      .string()
      .trim()
      .regex(/^https:\/\/[a-z0-9.-]+\/api\/webhooks\/ayewatch$/i, "must be https://<this app>/api/webhooks/ayewatch")
      .optional(),
  }),
  z.object({ action: z.literal("create"), topic: z.record(z.string(), z.unknown()) }),
  z.object({ action: z.enum(["pause", "resume"]), id: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]) }),
  z.object({
    action: z.literal("update"),
    id: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]),
    topic: z.record(z.string(), z.unknown()),
  }),
]);

function reply(r: AwResult, extra: Record<string, unknown> = {}) {
  return r.ok
    ? NextResponse.json({ ok: true, ...extra, result: redact(r.data) })
    : NextResponse.json({ ok: false, error: r.error }, { status: r.status >= 400 && r.status < 600 ? r.status : 502 });
}

export async function GET(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  if (!ayewatchEnabled()) return NextResponse.json({ connected: false, error: "AYEWATCH_API_KEY is not set on the server." }, { status: 503 });
  const [webhook, topics] = await Promise.all([getWebhook(), listTopics()]);
  return NextResponse.json({
    connected: true,
    hookUrl: ayewatchHookUrl(),
    webhook: webhook.ok ? webhook.data : { error: webhook.error },
    topics: topics.ok ? redact(topics.data) : { error: topics.error },
  });
}

export async function POST(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;
  if (!ayewatchEnabled()) return NextResponse.json({ ok: false, error: "AYEWATCH_API_KEY is not set on the server." }, { status: 503 });
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Expected {action: "set-webhook"} | {action: "create", topic: {...}} | {action: "pause" | "resume", id} | {action: "update", id, topic: {...}}.' },
      { status: 400 },
    );
  }
  const a = parsed.data;
  switch (a.action) {
    case "set-webhook":
      return reply(await setWebhook(a.url ?? ayewatchHookUrl()), { hookUrl: a.url ?? ayewatchHookUrl() });
    case "create":
      return reply(await awCall("POST", "/topics", a.topic));
    case "pause":
    case "resume":
      return reply(await awCall("PUT", `/topics/${a.id}`, { is_active: a.action === "resume" }));
    case "update":
      return reply(await awCall("PUT", `/topics/${a.id}`, a.topic));
  }
}
