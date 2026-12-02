// Credit guard: a Claude Code hook that stops any session on this Mac from
// spending past the day’s credit plan (up to 5% over the day’s target, never
// more). It runs before and after every MCP tool call.
//
//   PreToolUse          prices the call, and blocks it if today's use + the call
//                       would pass today's hard stop (target + 5%), or if the
//                       call is not part of the plan at all (Crustdata web search,
//                       watches, company enrich, the Crustdata MCP script runner...;
//                       person enrich only one profile at a time, work email only).
//   PostToolUse         records what the call actually cost (Crustdata reports it
//                       in every reply) in today's ledger.
//   PostToolUseFailure  a failed call costs nothing.
//
// Today's plan comes from the GTM engine (GET /api/agent/caps, refreshed every
// 5 minutes, cached in ~/.claude/credit-guard/plan.json). Today's use is the
// larger of what the engine has logged and this Mac's own ledger. If the engine
// can't be reached and there's no plan for today, built-in caps apply.
//
// Commands (for people and the hourly run; they never print the key):
//   node credit-guard.mjs status                      today's plan and use per tool
//   node credit-guard.mjs snitchfeed-pace <used> <topic status>
//                                                     pause / resume / none for the
//                                                     SnitchFeed hiring-posts search
//
// Install: ~/.claude/settings.json → hooks PreToolUse, PostToolUse and
// PostToolUseFailure, matcher "mcp__.*", command
//   node <repo>/tools/credit-guard.mjs hook
// No dependencies (Node 21.7+ for process.loadEnvFile).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ENV_FILE = process.env.GTM_ENV_FILE || path.join(path.dirname(new URL(import.meta.url).pathname), "..", ".env.agent");
const DEFAULT_URL = "";
const STATE_DIR = process.env.CREDIT_GUARD_DIR || path.join(os.homedir(), '.claude', 'credit-guard');
const PLAN_FILE = path.join(STATE_DIR, 'plan.json');
const SNITCH_FILE = path.join(STATE_DIR, 'snitchfeed-guard.json');
const LOG_FILE = path.join(STATE_DIR, 'guard.log');
const PLAN_MAX_AGE_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
/** Over-target tolerance when there's no plan from the engine (5%). */
const TOLERANCE_FALLBACK = 0.05;

/** Used when the engine can't be reached and there's no plan for today. Edit to match your plans. */
const FALLBACK_TARGETS = { crustdata: 4, theirstack: 10, apollo: 6, hunter: 1.5, prospeo: 3, lusha: 1 };
const MON_SAT_ONLY = new Set(['crustdata', 'theirstack']);
/** Days Crustdata may run (0 = Sunday). */
const CRUSTDATA_DAYS = new Set([1, 2, 3, 4, 5, 6]);

/** Connector ids on this Mac → provider. Names are a fallback for other surfaces (claude_ai_Crustdata...). */
const SERVERS = (() => {
  // Connector ids are different on every account (claude.ai connectors show up as
  // mcp__<uuid>__<tool>). The /gtm-setup skill writes them to this file, e.g.
  // {"0c1d...": "apollo", "9f2e...": "hunter"}. Names are matched as a fallback.
  try {
    return JSON.parse(fs.readFileSync(path.join(STATE_DIR, "servers.json"), "utf8"));
  } catch {
    return {};
  }
})();

const LABEL = {
  crustdata: 'Crustdata',
  crustdata_exec: 'Crustdata MCP',
  apollo: 'Apollo',
  hunter: 'Hunter',
  prospeo: 'Prospeo',
  lusha: 'Lusha',
  theirstack: 'TheirStack',
  snitchfeed: 'SnitchFeed',
};

// ---------------------------------------------------------------- small helpers

function todayIST(now = Date.now()) {
  return new Date(now + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}
function istWeekday(ymd) {
  return new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 Sunday
}
const r2 = (n) => Math.round(n * 100) / 100;
const fmt = (n) => (Number.isInteger(n) ? String(n) : String(r2(n)));

function ensureDir() {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
}
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}
function log(line) {
  try {
    ensureDir();
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch {
    /* logging never blocks a call */
  }
}

/** A lock so two calls at once can't both squeeze under the cap. */
function withLock(fn) {
  ensureDir();
  const lock = path.join(STATE_DIR, 'lock');
  const started = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch {
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 15_000) fs.rmdirSync(lock); // left by a crashed run
      } catch {
        /* someone else just removed it */
      }
      if (Date.now() - started > 8000) throw new Error('credit guard lock timeout');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    return fn();
  } finally {
    try {
      fs.rmdirSync(lock);
    } catch {
      /* already gone */
    }
  }
}

// ---------------------------------------------------------------- the plan

function loadKey() {
  try {
    process.loadEnvFile(ENV_FILE);
  } catch {
    /* no .env: the plan falls back to the cache or the built-in caps */
  }
  return {
    key: (process.env.GTM_INGEST_KEY ?? '').trim(),
    base: (process.env.GTM_URL ?? '').trim() || DEFAULT_URL,
  };
}

async function hq(method, pathname, body) {
  const { key, base } = loadKey();
  if (!key) throw new Error('no engine key');
  const url = new URL(pathname, base);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('engine URL must be https');
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`engine HTTP ${res.status}`);
  return res.json();
}

/** Today's plan: fresh from the engine, else today's cache, else the built-in caps. */
async function getPlan() {
  const today = todayIST();
  const cached = readJson(PLAN_FILE, null);
  if (cached?.plan?.date === today && Date.now() - cached.fetchedAt < PLAN_MAX_AGE_MS) return { ...cached.plan, source: 'engine' };
  try {
    const plan = await hq('GET', '/api/agent/caps');
    if (plan?.date && plan.tools) {
      ensureDir();
      writeJson(PLAN_FILE, { fetchedAt: Date.now(), plan });
      return { ...plan, source: 'engine' };
    }
  } catch (err) {
    log(`plan fetch failed: ${String(err?.message ?? err).slice(0, 120)}`);
  }
  if (cached?.plan?.date === today) return { ...cached.plan, source: 'cache' };
  const sunday = istWeekday(today) === 0;
  const tools = {};
  for (const [tool, target] of Object.entries(FALLBACK_TARGETS)) {
    const t = (sunday && MON_SAT_ONLY.has(tool)) || (tool === 'crustdata' && !CRUSTDATA_DAYS.has(istWeekday(today))) ? 0 : target;
    tools[tool] = { target: t, stopAt: r2(t * (1 + TOLERANCE_FALLBACK)), usedToday: 0 };
  }
  return { date: today, tolerancePct: TOLERANCE_FALLBACK * 100, tools, snitchfeed: null, snitchfeedChangesAllowed: false, source: 'built-in' };
}

// ---------------------------------------------------------------- the ledger

function ledgerFile(day) {
  return path.join(STATE_DIR, `ledger-${day}.json`);
}
function localUsed(ledger, tool) {
  let n = 0;
  for (const e of Object.values(ledger.entries ?? {})) {
    if (e.tool !== tool || e.status === 'failed') continue;
    n += e.status === 'done' ? (e.actual ?? e.est) : e.est;
  }
  return n;
}

// ---------------------------------------------------------------- pricing

/** All values of `key` anywhere inside a filter tree. */
function collect(node, key, out = []) {
  if (Array.isArray(node)) for (const n of node) collect(n, key, out);
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === key && typeof v === 'string') out.push(v);
      else collect(v, key, out);
    }
  }
  return out;
}

/** Crustdata person search: premium field groups per result (from Crustdata's rate card; check yours). */
const PERSON_PREMIUM = {
  education: 0.1,
  experience: 0.1,
  skills: 0.1,
  certifications: 0.2,
  honors: 0.2,
  professional_network: 0.2,
  research_profiles: 0.2,
  dev_platform_profiles: 0.8,
};
function personGroups(paths) {
  const groups = new Set();
  for (const p of paths) {
    const g = String(p).split('.')[0];
    if (g in PERSON_PREMIUM) groups.add(p.startsWith('dev_platform_profiles.repos') ? 'repos' : g);
  }
  return groups;
}
function groupCost(groups) {
  let n = 0;
  for (const g of groups) n += g === 'repos' ? 2.5 : PERSON_PREMIUM[g];
  return n;
}

/** The largest list of things in the call (people, domains...), at least 1. */
function itemCount(input) {
  let max = 0;
  const walk = (v, depth) => {
    if (depth > 4 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      if (v.length && v.every((x) => typeof x === 'string' || (x && typeof x === 'object' && !Array.isArray(x)))) max = Math.max(max, v.length);
      return;
    }
    for (const [k, x] of Object.entries(v)) if (!/^(fields|filters|exclude|include|columns)/i.test(k)) walk(x, depth + 1);
  };
  walk(input, 0);
  return Math.max(1, max);
}

const deny = (why) => ({ deny: why });
const free = { cost: null };
const cost = (n, note = '') => ({ cost: r2(n), note });

const CRUST_FREE =
  /^crustdata_(credit_costs|credits_check(_v2)?|account_.*|healthz|autocomplete_.*|company_identify(_v2)?|get_batch|list_batches|list_my_skills|install_skills|skill_versions|get_skill_body|get_skill_file|watch_(list|get|runs|run_summary|preview_notification|test|cancel)|watcher_(list|get|runs|run_summary|simulate|cancel))$/;

function priceCrustdata(name, input) {
  if (CRUST_FREE.test(name)) return free;
  const p = input?.params ?? input ?? {};
  if (name === 'crustdata_job_search') {
    const limit = p.limit ?? 20;
    if (limit === 0) return free;
    if (limit > 100) return deny('Crustdata job search is limited to 100 jobs a call.');
    return { ...cost(limit * 0.03), perUnit: 0.03, unitWord: 'jobs' };
  }
  if (name === 'crustdata_people_search_db_v2') {
    if (typeof p.limit !== 'number') return deny('Crustdata people search needs an explicit "limit" (at most 10), so the guard can price it.');
    if (p.limit === 0) return free;
    if (p.limit > 10) return deny('Crustdata people search is for finding one company\'s founder: at most 10 people a call (it was 25-30 a call on 26-27 Nov, about 24 credits a day).');
    const filterGroups = personGroups(collect(p.filters, 'field'));
    const fieldGroups = Array.isArray(p.fields) ? personGroups(p.fields) : new Set(['experience', 'education']);
    const unit = 0.03 + groupCost(filterGroups) + groupCost(fieldGroups) + (Array.isArray(p.fields) ? 0 : 0.2);
    return { ...cost(p.limit * unit), perUnit: r2(unit), unitWord: 'people' };
  }
  // Work-email lookups for Hot leads from LinkedIn posts, so the credits get used:
  // one person a call, by profile URL, work email only.
  if (name === 'crustdata_people_enrich_v2') {
    if (p.realtime) return deny('Crustdata realtime enrich costs 7 credits a person and is not part of the plan.');
    const urls = Array.isArray(p.professional_network_profile_urls) ? p.professional_network_profile_urls : [];
    if (urls.length !== 1) return deny('Crustdata enrich is for one lead at a time: exactly one profile URL a call (about 2 credits with the work email).');
    const f = JSON.stringify(p.fields ?? '');
    if (/personal_email|phone|social_post|posts|dev_platform|research/.test(f)) {
      return deny('Only the work email is part of the plan: personal emails, phone numbers, posts, dev and research profiles are not. Ask for "basic_profile", "experience" and "contact.business_emails" only.');
    }
    const per = 1 + (/business_email|work_email/.test(f) ? 1 : 0);
    return { ...cost(per), perUnit: per, unitWord: 'people' };
  }
  return deny(
    `Crustdata ${name.replace(/^crustdata_/, '')} is not part of the plan. Crustdata is only for client leads: job search, a founder lookup with people search for one company, and a work-email lookup for one lead at a time. The owner can change this.`,
  );
}

function priceCrustdataExec(name, input) {
  if (name === 'execute') {
    if (input?.dry_run === true) return free;
    return deny('The Crustdata MCP script runner can make any number of paid Crustdata calls in one go, so the credit guard blocks it. Use the Crustdata connector\'s own tools (job search, people search) instead.');
  }
  if (['list_tools', 'get_schema', 'feedback'].includes(name)) return free;
  return deny(`Crustdata MCP ${name} is not part of the plan.`);
}

function priceApollo(name, input) {
  if (/purchase/.test(name)) return deny('Buying from Apollo needs the owner.');
  if (/^apollo_agent_/.test(name) && !/^apollo_agent_(explain_howto|poll_task)$/.test(name)) {
    return deny('Apollo\'s agent tools can spend credits in ways the guard can\'t price. Use people match or search instead.');
  }
  if (name === 'apollo_people_match') {
    if (input?.reveal_phone_number) return deny('Apollo phone reveals cost extra credits and are not part of the plan.');
    return cost(1);
  }
  if (name === 'apollo_people_bulk_match') {
    if (input?.reveal_phone_number) return deny('Apollo phone reveals cost extra credits and are not part of the plan.');
    return { ...cost(Array.isArray(input?.details) ? input.details.length : itemCount(input)), perUnit: 1, unitWord: 'people' };
  }
  if (name === 'apollo_organizations_enrich' || name === 'apollo_mixed_companies_search' || name === 'apollo_organizations_job_postings') return cost(1);
  if (name === 'apollo_organizations_bulk_enrich') return { ...cost(itemCount(input)), perUnit: 1, unitWord: 'companies' };
  return free;
}

function priceHunter(name, input) {
  switch (name) {
    case 'Domain-Search':
      return cost(Math.max(1, Math.ceil((Number(input?.limit) || 10) / 10)));
    case 'Email-Finder':
    case 'Person-Enrichment':
    case 'Company-Enrichment':
    case 'Combined-Enrichment':
      return cost(1);
    case 'Email-Verifier':
      return cost(0.5);
    case 'Bulk-Domain-Search':
    case 'Reveal-Emails':
      return { ...cost(itemCount(input)), perUnit: 1, unitWord: 'items' };
    default:
      return free;
  }
}

function pricePropseo(name, input) {
  if (name === 'enrich_person') return cost(input?.enrich_mobile || input?.data?.enrich_mobile ? 10 : 1);
  if (name === 'enrich_company' || name === 'search_person' || name === 'search_company') return cost(1);
  if (name === 'bulk_enrich_person' || name === 'bulk_enrich_company') return { ...cost(itemCount(input)), perUnit: 1, unitWord: 'items' };
  return free;
}

const LUSHA_FREE =
  /(_filters$|^account_usage$|^get_supported_integrations$|^icp_profiles_get$|^icp_filters_get$|^table_list$|^table_status$|^table_list_columns$|^table_columns_catalog$|^table_get_entities$|^waterfall_status_get$|^purchase_options$|^contacts_enrich_job_(status|list|results)$|^conversations_|^prospecting_(contact|company)_search$)/;
function priceLusha(name, input) {
  if (LUSHA_FREE.test(name)) return free;
  if (/connect_crm|export_|^table_|^icp_profile_(create|update|delete|status_set)$/.test(name)) return free;
  return { ...cost(itemCount(input)), perUnit: 1, unitWord: 'items' };
}

function priceTheirStack(name, input) {
  if (/purchase|billing_invoice|cancel_subscription/.test(name)) return deny('Billing changes in TheirStack need the owner.');
  if (/^(create_webhook|update_webhook_status|update_webhook|retry_webhook_events|create_sales_signal|update_sales_signal|change_sales_signal_filters|send_companies_to_crm|sync_crm)$/.test(name)) {
    return deny(`TheirStack ${name} sets up spending that keeps going after this run, so the credit guard blocks it. The owner can do it in TheirStack's web app.`);
  }
  if (name === 'search_jobs') {
    const limit = Number(input?.limit ?? input?.body?.limit ?? 25);
    if (limit <= 0) return cost(1);
    return { ...cost(limit), perUnit: 1, unitWord: 'jobs' };
  }
  if (name === 'search_companies') return { ...cost(Number(input?.limit ?? 25) * 3), perUnit: 3, unitWord: 'companies' };
  if (/^count_/.test(name)) return cost(1);
  if (name === 'get_company_technographics' || name === 'get_company_buying_intents') return cost(3);
  return free;
}

const SNITCH_GATED =
  /^snitchfeed_(create_topic|create_topic_query|update_topic_query|search_.*|extract_linkedin_post_.*|get_linkedin_(company_posts|profile_posts|profile_comments)|resolve_tracked_author_profile|test_.*_query)$/;
function priceSnitchfeed(name, input, plan) {
  if (name === 'snitchfeed_search_linkedin_industries') return free;
  const statusOnly =
    name === 'snitchfeed_update_topic' && Object.keys(input ?? {}).every((k) => ['topic_id', 'context', 'current_name', 'status'].includes(k));
  if (name === 'snitchfeed_update_topic' && !statusOnly) {
    if (plan.snitchfeedChangesAllowed) return free;
    return deny('Changing a SnitchFeed topic (scan intervals, subreddits, authors) changes what the month spends, so it\'s locked. The owner can allow changes for today in the GTM engine: Settings → Tool limits → SnitchFeed changes.');
  }
  if (SNITCH_GATED.test(name)) {
    if (plan.snitchfeedChangesAllowed) return free;
    return deny('SnitchFeed search changes and one-off searches spend credits outside the plan (a changed search re-scans the past month, about 35-40 credits), so they\'re locked. The owner can allow them for today in the GTM engine: Settings → Tool limits → SnitchFeed changes.');
  }
  return free;
}

function providerOf(toolName) {
  const m = /^mcp__(.+?)__(.+)$/.exec(toolName ?? '');
  if (!m) return null;
  const [, server, name] = m;
  let provider = SERVERS[server] ?? null;
  if (!provider) {
    const s = server.toLowerCase();
    if (s.includes('crustdata')) provider = /mcp$/.test(s) || ['execute', 'list_tools', 'get_schema', 'watch'].includes(name) ? 'crustdata_exec' : 'crustdata';
    else if (s.includes('apollo')) provider = 'apollo';
    else if (s.includes('hunter')) provider = 'hunter';
    else if (s.includes('prospeo')) provider = 'prospeo';
    else if (s.includes('lusha')) provider = 'lusha';
    else if (s.includes('theirstack')) provider = 'theirstack';
    else if (s.includes('snitchfeed')) provider = 'snitchfeed';
  }
  if (!provider) {
    if (name.startsWith('crustdata_')) provider = 'crustdata';
    else if (name.startsWith('snitchfeed_')) provider = 'snitchfeed';
    else if (name.startsWith('apollo_')) provider = 'apollo';
  }
  return provider ? { provider, name } : null;
}

function price(provider, name, input, plan) {
  switch (provider) {
    case 'crustdata':
      return priceCrustdata(name, input);
    case 'crustdata_exec':
      return priceCrustdataExec(name, input);
    case 'apollo':
      return priceApollo(name, input);
    case 'hunter':
      return priceHunter(name, input);
    case 'prospeo':
      return pricePropseo(name, input);
    case 'lusha':
      return priceLusha(name, input);
    case 'theirstack':
      return priceTheirStack(name, input);
    case 'snitchfeed':
      return priceSnitchfeed(name, input, plan);
    default:
      return free;
  }
}

/** What a finished call really cost, when the tool says (Crustdata prints it in every reply). */
function actualCost(provider, response) {
  if (provider !== 'crustdata') return null;
  const text = typeof response === 'string' ? response : JSON.stringify(response ?? '');
  const m = /spent_this_call\\?"?\s*:\s*([0-9.]+)/.exec(text) ?? /spent ([0-9.]+) this call/.exec(text);
  return m ? Number(m[1]) : null;
}

// ---------------------------------------------------------------- the hook

function out(obj) {
  process.stdout.write(JSON.stringify(obj));
}
function denyCall(reason) {
  out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Credit guard: ${reason}` } });
}

async function report(tool, name, reason, estimate, leftToday) {
  try {
    await hq('POST', '/api/agent/caps', { tool, toolName: name, reason: reason.slice(0, 600), estimate: estimate ?? null, leftToday: leftToday ?? null });
    log(`reported block of ${tool} ${name} to the engine`);
  } catch (err) {
    log(`could not report the block to the engine: ${String(err?.message ?? err).slice(0, 120)}`);
  }
}

async function pre(evt) {
  const hit = providerOf(evt.tool_name);
  if (!hit) return;
  const { provider, name } = hit;
  const plan = await getPlan();
  const p = price(provider, name, evt.tool_input ?? {}, plan);

  // Remember when the guard pauses or resumes SnitchFeed, so it only resumes what it paused.
  if (provider === 'snitchfeed' && name === 'snitchfeed_update_topic' && evt.tool_input?.status) {
    ensureDir();
    writeJson(SNITCH_FILE, { topicId: evt.tool_input.topic_id, status: evt.tool_input.status, at: new Date().toISOString() });
  }

  if (p.deny) {
    log(`DENY ${provider} ${name}: ${p.deny}`);
    denyCall(p.deny);
    await report(LABEL[provider] ?? provider, name, p.deny, null, null);
    return;
  }
  if (p.cost === null || p.cost === undefined) return; // free

  const tool = provider === 'crustdata_exec' ? 'crustdata' : provider;
  const tp = plan.tools?.[tool];
  if (!tp || tp.stopAt === null || tp.stopAt === undefined) return; // no limit set for this tool
  const day = plan.date;

  let verdict = null;
  withLock(() => {
    const file = ledgerFile(day);
    const ledger = readJson(file, { entries: {} });
    const usedLocal = localUsed(ledger, tool);
    const used = Math.max(Number(tp.usedToday) || 0, usedLocal);
    const left = r2(Math.max(0, tp.stopAt - used));
    if (used + p.cost > tp.stopAt + 1e-9) {
      verdict = { left, used };
      return;
    }
    ledger.entries[evt.tool_use_id || `${Date.now()}-${Math.random()}`] = { tool, name, est: p.cost, status: 'reserved', at: Date.now() };
    writeJson(file, ledger);
  });

  if (verdict) {
    const label = LABEL[tool] ?? tool;
    const fits = p.perUnit ? Math.floor((verdict.left + 1e-9) / p.perUnit) : 0;
    const smaller = fits > 0 ? ` A smaller call fits: at most ${fits} ${p.unitWord} (about ${fmt(p.perUnit)} each).` : '';
    const reason =
      `${label} today: ${fmt(verdict.used)} used of a ${fmt(tp.target)} target, hard stop ${fmt(tp.stopAt)} (target + ${fmt(plan.tolerancePct)}%). ` +
      `This call would cost about ${fmt(p.cost)}, and only ${fmt(verdict.left)} is left.${smaller} ` +
      `Otherwise skip this step today and say so in the brief. The limits are in the GTM engine (Settings → Tool limits).`;
    log(`DENY ${tool} ${name}: est ${p.cost}, used ${verdict.used}, stop ${tp.stopAt}`);
    denyCall(reason);
    await report(label, name, reason, p.cost, verdict.left);
    return;
  }
  log(`ok ${tool} ${name}: est ${p.cost} (plan from ${plan.source})`);
}

function post(evt, failed) {
  const hit = providerOf(evt.tool_name);
  if (!hit || !evt.tool_use_id) return;
  const day = todayIST();
  const file = ledgerFile(day);
  if (!fs.existsSync(file)) return;
  withLock(() => {
    const ledger = readJson(file, { entries: {} });
    const e = ledger.entries?.[evt.tool_use_id];
    if (!e) return;
    if (failed) e.status = 'failed';
    else {
      e.status = 'done';
      const actual = actualCost(hit.provider, evt.tool_response);
      if (actual !== null && Number.isFinite(actual)) e.actual = actual;
    }
    writeJson(file, ledger);
  });
}

async function hook() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let evt;
  try {
    evt = JSON.parse(raw);
  } catch {
    return;
  }
  const hit = providerOf(evt.tool_name);
  try {
    if (evt.hook_event_name === 'PreToolUse') await pre(evt);
    else if (evt.hook_event_name === 'PostToolUse') post(evt, false);
    else if (evt.hook_event_name === 'PostToolUseFailure') post(evt, true);
  } catch (err) {
    log(`error on ${evt.tool_name}: ${String(err?.message ?? err).slice(0, 200)}`);
    // Paid Crustdata is real money: if the guard itself breaks, block it. Free plans go ahead.
    if (evt.hook_event_name === 'PreToolUse' && hit && (hit.provider === 'crustdata' || hit.provider === 'crustdata_exec')) {
      const p = price(hit.provider, hit.name, evt.tool_input ?? {}, { snitchfeedChangesAllowed: false });
      if (p.cost !== null || p.deny) denyCall('the credit guard hit an error, so paid Crustdata calls are blocked until it works again.');
    }
  }
}

// ---------------------------------------------------------------- commands

async function status() {
  const plan = await getPlan();
  const ledger = readJson(ledgerFile(plan.date), { entries: {} });
  console.log(`Credit plan for ${plan.date} (from ${plan.source}), hard stop = target + ${fmt(plan.tolerancePct)}%`);
  for (const [tool, tp] of Object.entries(plan.tools ?? {})) {
    if (tool === 'anthropic') continue;
    const local = localUsed(ledger, tool);
    const used = Math.max(Number(tp.usedToday) || 0, local);
    console.log(
      `  ${(LABEL[tool] ?? tool).padEnd(11)} used ${fmt(used).padStart(5)}  target ${tp.target === null ? '-' : fmt(tp.target)}  stop ${tp.stopAt === null ? '-' : fmt(tp.stopAt)}`,
    );
  }
  if (plan.snitchfeed) {
    const sf = plan.snitchfeed;
    console.log(`  SnitchFeed  day ${sf.dayOfPeriod} of ${sf.periodDays}: line ${sf.lineToday}, pause past ${sf.stopLineToday} (of ${sf.allowance})`);
  }
  console.log(`  SnitchFeed changes today: ${plan.snitchfeedChangesAllowed ? 'allowed' : 'locked'}`);
}

/** pause / resume / none for the SnitchFeed hiring-posts topic, given SnitchFeed's credits used and that topic's status. */
async function snitchfeedPace(usedArg, topicStatus) {
  const used = Number(usedArg);
  const plan = await getPlan();
  const sf = plan.snitchfeed;
  if (!sf || !Number.isFinite(used)) {
    console.log(JSON.stringify({ action: 'none', why: sf ? 'credits used must be a number' : 'no SnitchFeed plan' }));
    return;
  }
  const mark = readJson(SNITCH_FILE, null);
  const pausedByGuard = mark?.status === 'paused' && Number(mark.topicId) === sf.pauseTopicId;
  let action = 'none';
  let why = `${used} used, line ${sf.lineToday}, pause past ${sf.stopLineToday}`;
  if (used > sf.stopLineToday && topicStatus === 'active') action = 'pause';
  else if (used <= sf.lineToday && topicStatus === 'paused' && pausedByGuard) action = 'resume';
  else if (topicStatus === 'paused' && !pausedByGuard) why += '; paused by hand, so the guard leaves it';
  console.log(JSON.stringify({ action, topicId: sf.pauseTopicId, used, lineToday: sf.lineToday, stopLineToday: sf.stopLineToday, why }));
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'hook') await hook();
else if (cmd === 'status') await status();
else if (cmd === 'snitchfeed-pace') await snitchfeedPace(args[0], args[1]);
else {
  console.error('usage: node credit-guard.mjs hook | status | snitchfeed-pace <credits used> <active|paused>');
  process.exit(2);
}
