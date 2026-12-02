// GTM engine API helper for Claude's scheduled runs (the lead run, the hourly check, the founder brief).
//
// Usage:
//   node --env-file=.env.agent tools/hq.mjs <GET|POST|PATCH> <path> [json-file]
//
// Examples:
//   ... hq.mjs GET /api/agent/context
//   ... hq.mjs GET "/api/ingest/brief?date=2026-11-27"
//   ... hq.mjs POST /api/ingest/leads /path/to/scratch/leads.json
//   ... hq.mjs PATCH /api/agent/leads/42 /path/to/scratch/lead-42.json
//
// - Reads GTM_INGEST_KEY and GTM_URL (both required), from .env.agent at the repo root.
// - <path> must start with "/" (for example /api/ingest/leads). Full URLs are refused, so the key only
//   ever goes to GTM_URL.
// - POST and PATCH need a JSON file; GET takes none.
// - Prints "HTTP <status>" on the first line, then the response JSON, pretty-printed.
// - Exit code: 0 for HTTP 200-399, 1 for HTTP 400 or above, 2 for a usage, file or network problem.
// - Never prints the key, not even in error messages. No dependencies (Node 20.6+ for --env-file).
import { readFileSync } from 'node:fs';

const DEFAULT_URL = '';
const TIMEOUT_MS = 120_000; // POST /api/ingest/signals with curate:true can take about a minute
const USAGE = 'usage: node --env-file=.env.agent tools/hq.mjs <GET|POST|PATCH> <path> [json-file]';

const key = (process.env.GTM_INGEST_KEY ?? '').trim();

/** Remove the key from any text before it is printed. */
function hide(text) {
  const s = String(text);
  return key ? s.split(key).join('[hidden]') : s;
}

function fail(message, code = 2) {
  console.error(hide(message));
  process.exit(code);
}

const [methodArg, pathArg, fileArg, ...extra] = process.argv.slice(2);
const method = (methodArg ?? '').toUpperCase();
if (!['GET', 'POST', 'PATCH'].includes(method) || !pathArg || extra.length) fail(USAGE);
if (!pathArg.startsWith('/') || pathArg.startsWith('//')) {
  fail(`The path must start with "/", for example /api/agent/context (got "${pathArg}"). Full URLs are not allowed.`);
}
if (method === 'GET' && fileArg) fail('GET takes no JSON file.');
if (method !== 'GET' && !fileArg) fail(`${method} needs a JSON file with the request body.\n${USAGE}`);

if (!key) {
  fail('GTM_INGEST_KEY is not set. Put it in .env.agent at the repo root and run: node --env-file=.env.agent tools/hq.mjs ...');
}

let base;
try {
  base = new URL((process.env.GTM_URL ?? '').trim() || DEFAULT_URL);
} catch {
  fail('GTM_URL is not set or not a valid URL. Put it in .env.agent, for example GTM_URL=https://your-engine.vercel.app');
}
const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
if (base.protocol !== 'https:' && !(base.protocol === 'http:' && local)) {
  fail('GTM_URL must start with https:// (plain http is only allowed for localhost).');
}

const url = new URL(base.origin + pathArg);

let body;
if (fileArg) {
  let raw;
  try {
    raw = readFileSync(fileArg, 'utf8');
  } catch (err) {
    fail(`Could not read ${fileArg}: ${err.code ?? err.message}`);
  }
  try {
    JSON.parse(raw);
  } catch (err) {
    fail(`${fileArg} is not valid JSON: ${err.message}`);
  }
  body = raw;
}

let res;
try {
  res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
} catch (err) {
  const why = err?.name === 'TimeoutError' ? `no answer within ${TIMEOUT_MS / 1000} s` : err?.cause?.code ?? err?.message ?? 'unknown error';
  fail(`Request to ${url.origin}${url.pathname} failed: ${why}`);
}

const text = await res.text();
console.log(`HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`);
let out;
try {
  out = JSON.stringify(JSON.parse(text), null, 2);
} catch {
  out = text.length > 4000 ? `${text.slice(0, 4000)}\n... (${text.length - 4000} more characters cut)` : text;
}
if (out) console.log(hide(out));
process.exitCode = res.status >= 400 ? 1 : 0;
