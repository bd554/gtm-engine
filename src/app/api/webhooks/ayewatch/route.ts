/**
 * POST /api/webhooks/ayewatch — AyeWatch sends a `topic.update` event each
 * time one of its monitors (your X searches) finds new posts.
 *
 * Signed with HMAC-SHA256 of the raw body, keyed with AyeWatch's webhook
 * secret, sent as `X-AyeWatch-Signature: sha256=<hex>`. The app reads the
 * secret from AyeWatch with AYEWATCH_API_KEY (see @/lib/sources/ayewatch);
 * AYEWATCH_WEBHOOK_SECRET, if set, is used instead.
 *
 * Each post becomes a `signals` row (source "ayewatch", status "new"); the
 * hourly listener run curates it like a SnitchFeed post. AyeWatch's payload has
 * no author or post list of its own: the post links come in `evidence`
 * ({quote, source_url}), so there is one signal per linked post, or one per
 * update when there are no links. A repeat (AyeWatch retries up to 10 times) is
 * skipped by (source, externalId). Answers within AyeWatch's 10 s limit: it
 * only stores, it doesn't call Claude.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb, schema } from "@/db";
import { env } from "@/lib/env";
import { normLink } from "@/lib/format";
import { webhookSecret } from "@/lib/sources/ayewatch";
import type { SIGNAL_PLATFORMS } from "@/lib/vocab";

export const dynamic = "force-dynamic";

type Platform = (typeof SIGNAL_PLATFORMS)[number];

function verifySignature(secret: string, header: string, rawBody: string): boolean {
  const given = header.trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const g = Buffer.from(given, "hex");
  return g.length === expected.length && timingSafeEqual(g, expected);
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : "");

function platformOf(url: string): Platform {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "other";
  }
  if (host === "x.com" || host === "twitter.com" || host.endsWith(".x.com") || host.endsWith(".twitter.com")) return "x";
  if (host.endsWith("reddit.com")) return "reddit";
  if (host.endsWith("linkedin.com")) return "linkedin";
  if (host === "news.ycombinator.com") return "hn";
  return "web";
}

/** X post links in one shape (x.com/<user>/status/<id>), so twitter.com and x.com copies match. */
function xPost(url: string): { id: string; user: string } | null {
  const m = url.match(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,30})\/status(?:es)?\/(\d+)/i);
  return m ? { user: m[1], id: `https://x.com/${m[1].toLowerCase()}/status/${m[2]}` } : null;
}

type Evidence = { quote: string; url: string };

function evidenceOf(ev: Record<string, unknown>): Evidence[] {
  const list = Array.isArray(ev.evidence) ? ev.evidence : [];
  const out: Evidence[] = [];
  for (const e of list) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    const url = str(o.source_url ?? o.sourceUrl ?? o.url, 2000);
    const quote = str(o.quote ?? o.text, 10_000);
    if (url || quote) out.push({ quote, url });
  }
  return out;
}

export async function POST(req: Request) {
  if (!env.ayewatchApiKey && !env.ayewatchWebhookSecret) {
    return NextResponse.json({ error: "AYEWATCH_API_KEY is not set on the server." }, { status: 503 });
  }
  const rawBody = await req.text();
  const sig = req.headers.get("x-ayewatch-signature") ?? "";
  let secret = await webhookSecret();
  // A mismatch may mean the secret was rotated: read it again once.
  if (secret && !verifySignature(secret, sig, rawBody) && !env.ayewatchWebhookSecret) secret = await webhookSecret(true);
  if (!secret) return NextResponse.json({ error: "Could not read the webhook secret from AyeWatch." }, { status: 503 });
  if (!verifySignature(secret, sig, rawBody)) return NextResponse.json({ error: "Bad signature" }, { status: 401 });

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    // Signed but not JSON: nothing to store, and a retry won't fix it.
    return NextResponse.json({ ok: true, ignored: "Body is not JSON." });
  }
  // The docs show a flat event; accept {data: {...}} too in case it gets wrapped.
  const top = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const ev = top.data && typeof top.data === "object" && !Array.isArray(top.data) && "topic_id" in (top.data as object) ? (top.data as Record<string, unknown>) : top;

  const updateId = str(ev.update_id, 100);
  const topicName = str(ev.topic_name, 500);
  const headline = str(ev.headline, 500);
  const content = str(ev.content, 10_000);
  const detail = str(ev.content_detail, 10_000);
  if (!updateId && !content && !headline) return NextResponse.json({ ok: true, ignored: "No update_id, headline or content." });

  const raw = {
    topic_id: ev.topic_id ?? null,
    topic_name: topicName,
    update_id: ev.update_id ?? null,
    headline,
    created_at: ev.created_at ?? null,
    novelty_class: ev.novelty_class ?? null,
    score: ev.score ?? null,
    trigger: ev.trigger ?? null,
    content: content.slice(0, 4_000),
    content_detail: detail.slice(0, 4_000),
  };
  const score = typeof ev.score === "number" && ev.score >= 0 && ev.score <= 100 ? (ev.score > 1 ? ev.score / 100 : ev.score) : null;

  const evidence = evidenceOf(ev);
  const linked = evidence.filter((e) => e.url);
  const rows: (typeof schema.signals.$inferInsert)[] = [];
  const seen = new Set<string>();

  for (const e of linked) {
    const x = xPost(e.url);
    const externalId = (x?.id ?? normLink(e.url)).slice(0, 300);
    if (!externalId || seen.has(externalId)) continue;
    seen.add(externalId);
    // With one post the update's own text is about that post; with several it's a mix.
    const extra = linked.length === 1 ? [content, detail].filter((t) => t && t !== e.quote) : [];
    const text = [e.quote, ...extra.map((t) => `AyeWatch note: ${t}`)].filter(Boolean).join("\n\n").slice(0, 10_000);
    rows.push({
      source: "ayewatch",
      platform: platformOf(e.url),
      externalId,
      url: e.url,
      author: x ? `@${x.user}` : "",
      authorUrl: x ? `https://x.com/${x.user}` : "",
      // The headline sums up the whole update, so it only fits as a title when there's one post.
      title: linked.length === 1 ? headline : "",
      text: text || headline,
      query: topicName,
      sourceScore: score,
      raw,
      status: "new",
    });
  }

  if (!rows.length) {
    const quotes = evidence.map((e) => e.quote).filter(Boolean);
    const firstUrl = (content.match(/https?:\/\/\S+/) ?? [""])[0].replace(/[).,]+$/, "");
    rows.push({
      source: "ayewatch",
      platform: firstUrl ? platformOf(firstUrl) : "other",
      externalId: `update:${updateId || createHash("sha256").update(rawBody).digest("hex").slice(0, 24)}`,
      url: firstUrl,
      title: headline,
      text: [content, detail, ...quotes].filter(Boolean).join("\n\n").slice(0, 10_000) || headline,
      query: topicName,
      sourceScore: score,
      raw,
      status: "new",
    });
  }

  const db = await getDb();
  const ins = await db
    .insert(schema.signals)
    .values(rows)
    .onConflictDoNothing({ target: [schema.signals.source, schema.signals.externalId] })
    .returning({ id: schema.signals.id });
  const inserted = ins.length;
  const skipped = rows.length - inserted;

  await db.insert(schema.jobRuns).values({
    job: "ingest",
    status: "ok",
    stats: { by: "ayewatch", trigger: "webhooks/ayewatch", topic: topicName.slice(0, 120), updateId, fetched: rows.length, inserted, skipped },
    finishedAt: new Date(),
  });

  return NextResponse.json({ ok: true, inserted, skipped });
}
