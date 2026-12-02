/**
 * Claude API access, used for:
 * - curating listener signals into leads (src/lib/curate.ts);
 * - reading numbers off analytics screenshots (src/lib/vision.ts), and off
 *   exported spreadsheets and PDFs in the weekly review (document blocks).
 *
 * Off when ANTHROPIC_API_KEY is missing: callers check `aiEnabled()` and fall
 * back to manual entry. Requests use structured outputs (a Zod schema), and the
 * server-side refusal fallback so a rare policy decline doesn't fail the job.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { env } from "./env";

let client: Anthropic | null = null;

export function aiEnabled(): boolean {
  return Boolean(env.anthropicApiKey);
}

export function anthropic(): Anthropic {
  if (!env.anthropicApiKey) throw new Error("ANTHROPIC_API_KEY is not set.");
  client ??= new Anthropic({ apiKey: env.anthropicApiKey });
  return client;
}

export type ImageInput = { data: Buffer; mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" };

/**
 * A file sent as a document block (weekly review): a PDF as it
 * is, or text (a spreadsheet turned into a plain table). `title` is shown to
 * Claude as the document's name.
 */
export type DocumentInput = { kind: "pdf"; data: Buffer; title?: string } | { kind: "text"; text: string; title?: string };

function documentBlock(doc: DocumentInput): Anthropic.Beta.BetaContentBlockParam {
  const title = doc.title?.trim().slice(0, 200) || undefined;
  return doc.kind === "pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: doc.data.toString("base64") }, title }
    : { type: "document", source: { type: "text", media_type: "text/plain", data: doc.text }, title };
}

export type ParseResult<T> =
  | { ok: true; value: T; usage: { inputTokens: number; outputTokens: number } }
  | { ok: false; error: string; usage?: { inputTokens: number; outputTokens: number } };

/**
 * One Claude call that returns an object matching `schema`.
 * `effort` defaults to "low": these are short extraction/judgement tasks.
 */
export async function parseWithClaude<S extends z.ZodType>(opts: {
  schema: S;
  system: string;
  prompt: string;
  images?: ImageInput[];
  /** PDFs or text documents, sent before the images and the prompt. */
  documents?: DocumentInput[];
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  /** Give up after this many milliseconds (no automatic retries when set). */
  timeoutMs?: number;
  /** Another Claude model than ANTHROPIC_MODEL, e.g. for a side-by-side test. */
  model?: string;
}): Promise<ParseResult<z.infer<S>>> {
  if (!aiEnabled()) return { ok: false, error: "Claude API is not connected (ANTHROPIC_API_KEY missing)." };
  try {
    const content: Anthropic.Beta.BetaContentBlockParam[] = [
      ...(opts.documents ?? []).map(documentBlock),
      ...(opts.images ?? []).map(
        (img): Anthropic.Beta.BetaContentBlockParam => ({
          type: "image",
          source: { type: "base64", media_type: img.mediaType, data: img.data.toString("base64") },
        }),
      ),
      { type: "text", text: opts.prompt },
    ];
    const model = opts.model ?? env.anthropicModel;
    const response = await anthropic().beta.messages.parse({
      model,
      max_tokens: opts.maxTokens ?? 4000,
      // Haiku has no server-side fallback model, so only the others ask for one.
      ...(/haiku/i.test(model) ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
      system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: opts.effort ?? "low", format: betaZodOutputFormat(opts.schema) },
      messages: [{ role: "user", content }],
    }, opts.timeoutMs ? { timeout: opts.timeoutMs, maxRetries: 0 } : undefined);
    const usage = { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
    if (response.stop_reason === "refusal") return { ok: false, error: "Claude declined this request.", usage };
    if (response.stop_reason === "max_tokens") return { ok: false, error: "Claude's answer was cut off (max_tokens).", usage };
    const value = response.parsed_output;
    if (value === null || value === undefined) return { ok: false, error: "Claude's answer didn't match the expected format.", usage };
    return { ok: true, value: value as z.infer<S>, usage };
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return { ok: false, error: "Claude API rate limit hit; try again in a minute." };
    if (err instanceof Anthropic.AuthenticationError) return { ok: false, error: "The Claude API key was rejected." };
    if (err instanceof Anthropic.APIError) return { ok: false, error: `Claude API error ${err.status}: ${err.message}` };
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Rough USD cost for the Tools page (Opus 5.5 $4 / $20, Sonnet 5.5 $2 / $10, Haiku 5.5 $0.10 / $0.50 per million tokens in / out). */
export function estimateCostUsd(inputTokens: number, outputTokens: number, model: string = env.anthropicModel): number {
  const [inRate, outRate] = model.includes("haiku") ? [0.1, 0.5] : model.includes("sonnet") ? [2, 10] : [4, 20];
  return (inputTokens * inRate + outputTokens * outRate) / 1_000_000;
}
