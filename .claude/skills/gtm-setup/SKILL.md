---
name: gtm-setup
description: Set up the GTM engine from zero. Run it locally first, then put it online (GitHub, Vercel, Neon, Resend), connect Gmail and the lead tools, switch on the credit guard and schedule the daily Claude runs. Use when someone has just unzipped or cloned this kit, says "set it up", "install", "deploy", "get it running", or is stuck on a setup step.
---

# Set up the GTM engine

You are walking a founder through setup. Assume they are not technical.

**How to work:**
- Do every step you can yourself. Ask them only for what needs a human: signing up, paying, clicking in a dashboard, pasting a key.
- One step at a time. Say what the step is for in one line, do it or tell them exactly what to click, then check it worked before moving on.
- Keep a checklist in `setup-progress.md` at the repo root (it's gitignored) so a later session can pick up where this one stopped. Read it first if it exists.

**Rules:**
- Never read, print or search `.env`, `.env.local` or `.env.agent`.
- Keys are pasted by the founder into the dashboard, or moved by a command that never prints them.
- Never create accounts, start trials or buy anything for them. Tell them what to sign up for, and what it costs (`docs/guide/03-costs.md`).

## Part 1: see it work on this computer (10 minutes, no accounts)

1. **Check the tools.** Run `node -v` (needs 20.6 or newer), `git --version` and `npm -v`. If Node is missing or old, tell them to install the LTS from nodejs.org, then continue.
2. **Install and start,** using their own email as the admin:
   ```bash
   npm ci
   ADMIN_EMAILS=you@yourcompany.com npm run db:setup   # a local database in ./.data
   ADMIN_EMAILS=you@yourcompany.com npm run dev        # http://localhost:3000
   ```
   Run `npm run dev` in the background and wait for "Ready".
3. **Sign in locally.**
   - Open http://localhost:3000 and type that email. Locally the sign-in code is shown on screen instead of emailed.
   - Or open `http://localhost:3000/api/dev/login?email=you@yourcompany.com` to go straight in (local only).
4. **Fill it with fake data so they can click around:** open `http://localhost:3000/api/dev/seed-demo` (or `curl http://localhost:3000/api/dev/seed-demo`). This only works locally.
5. **Tell them to look at four screens:** Today, Leads, Reach out and Tool calendar. Ask if they want to keep going.

## Part 2: fit it to their business

Run `/gtm-icp` now if `src/config/business.ts` still holds the example business. Everything later (searches, scoring, drafts) depends on it.

## Part 3: put it online (about 45 minutes)

Do these in order. After each one, write it in `setup-progress.md`.

1. **Their own private GitHub repo.**
   - If `gh` isn't installed, help them install the GitHub CLI (cli.github.com). If `gh auth status` fails, ask them to run `gh auth login` themselves.
   - If the folder came as a zip and isn't a git repo yet (`git status` fails), run `git init -b main && git add -A && git commit -m "Start my GTM engine"` first.
   - Then, with their yes: `gh repo create <name> --private --source . --push`.
   - Keep it private: their business config and playbook live in it.
2. **Vercel and the database.**
   - The founder signs up at vercel.com with GitHub, clicks Add New → Project, imports the repo and clicks Deploy. The first deploy may fail with no database; that's expected.
   - Then Storage → Create → **Neon** (Postgres) → connect it to the project. This fills in `DATABASE_URL` for them.
3. **The app's settings.** In Vercel → Project → Settings → Environment Variables, they add:
   - `APP_URL`: the production address, for example `https://your-engine.vercel.app`.
   - `ADMIN_EMAILS`: their work email (comma-separated for more admins).
   - `INGEST_API_KEY` and `CRON_SECRET`: two long random strings.
     - Make them with `openssl rand -hex 32 > /tmp/k1 && openssl rand -hex 32 > /tmp/k2`.
     - If they've run `npx vercel login` and `npx vercel link`, add them without printing: `npx vercel env add INGEST_API_KEY production < /tmp/k1`, and the same for `CRON_SECRET` with `/tmp/k2`.
     - Otherwise ask them to open the files and paste the values themselves.
     - Keep `/tmp/k1` for step 7 and Part 4, then delete both files.
   - `RESEND_API_KEY`: from step 4.
   - Optional, now or later:
     - `ANTHROPIC_API_KEY`: the hourly post check and screenshot reading.
     - `SLACK_WEBHOOK_URL`: new-lead pings.
     - `SNITCHFEED_API_KEY`.
     - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: from step 5.
   - The full list with one line each is in `.env.example`.
4. **Email for sign-in codes (Resend).**
   - The founder signs up at resend.com, adds their domain, and adds the DNS records Resend shows wherever their domain is managed (GoDaddy, Cloudflare and so on).
   - Then API Keys → Create → "Sending access" → paste it into Vercel as `RESEND_API_KEY`.
   - Optional: a webhook to `<APP_URL>/api/webhooks/resend` (events email.bounced and email.complained) with its secret as `RESEND_WEBHOOK_SECRET`.
5. **Sending lead emails from their own Gmail** (optional but recommended: emails typed from Gmail land in Primary more often).
   - Needs Google Workspace on their domain. They create a Google Cloud project, then:
     1. **OAuth consent screen:** type Internal, scopes `gmail.compose` and `gmail.metadata`.
     2. **Credentials → OAuth client ID → Web application,** with the redirect URI `<APP_URL>/api/google/callback`.
     3. Paste the client ID and secret into Vercel.
   - Each teammate then clicks **Connect Gmail** on Reach out.
6. **Redeploy and sign in.**
   - Push an empty commit (`git commit --allow-empty -m "Redeploy" && git push`) or click Redeploy in Vercel.
   - The build runs the database migrations itself.
   - They open `APP_URL`, type their admin email, and enter the code from their inbox.
7. **The hourly timer (GitHub Actions).** Vercel's free plan only allows one scheduled job a day, so a GitHub Action calls the app every hour. Set its two secrets without printing them:
   ```bash
   printf '%s' "https://your-engine.vercel.app" | gh secret set APP_URL
   gh secret set CRON_SECRET < /tmp/k2
   ```
   Then `gh workflow run hourly-listeners.yml` and check it with `gh run list --limit 1`.

## Part 4: the Claude side (about 20 minutes)

1. **`.env.agent`** at the repo root, for `tools/hq.mjs` and the credit guard.
   - Write it without printing the key: `printf 'GTM_URL=%s\nGTM_INGEST_KEY=%s\n' "https://your-engine.vercel.app" "$(cat /tmp/k1)" > .env.agent && rm -f /tmp/k1 /tmp/k2`.
   - Check: `node --env-file=.env.agent tools/hq.mjs GET /api/agent/context | head -1` should print `HTTP 200`.
2. **Connectors.** In Claude → Settings → Connectors, the founder connects what they'll use. Each is optional; the runs skip any that's missing.
   - **Inbox and calendar:** Gmail and Google Calendar (for the founder brief and reading alert emails).
   - **Lead sources:** Crustdata and TheirStack (job posts and companies), SnitchFeed (LinkedIn and X asks).
   - **Email finders:** Apollo, Hunter, Prospeo, Lusha.
3. **The credit guard** is already on: `.claude/settings.json` runs `tools/credit-guard.mjs` before and after every connector call in this folder.
   - It reads each tool's daily cap from the app (Settings → Tool limits).
   - Claude.ai connectors appear as `mcp__<id>__<tool>`. Look at your own tool list for each paid connector's id, and write them to `~/.claude/credit-guard/servers.json`, for example `{"<id>": "apollo", "<id>": "hunter", "<id>": "prospeo", "<id>": "lusha", "<id>": "theirstack", "<id>": "crustdata", "<id>": "snitchfeed"}`.
   - Check with `node tools/credit-guard.mjs status`.
4. **Free alerts.** Help them set up F5Bot (f5bot.com, free) with 5 to 10 keywords from `/gtm-icp`'s search list. Alerts arrive in Gmail, and `/gtm-hourly` reads them.
5. **Schedule the runs.** In the Claude desktop app → Scheduled tasks → New task, with this repo as the folder, they create:

   | Task | When | Prompt |
   |---|---|---|
   | Founder brief | 7:30 am every day | `/gtm-founder-brief` |
   | Lead run | 8:30 am Monday to Saturday | `/gtm-lead-run` |
   | Hourly check | every hour, 7 am to 11 pm | `/gtm-hourly` |
   | Weekly review | Sunday 11 pm | `/gtm-weekly-review` |

   The computer has to be on and awake at those times. On a Mac: System Settings → Battery → prevent sleeping when plugged in.
6. **First run, watched.**
   - Run `/gtm-lead-run` once by hand while they watch Today and Leads in the app.
   - Fix whatever looks wrong before trusting the schedule.

## Done means

- They can sign in at `APP_URL`.
- `GET /api/agent/context` answers `HTTP 200`.
- The hourly Action is green.
- `credit-guard.mjs status` shows their caps.
- One lead run has put leads and drafts in the app.

Say what's done and what's left, in plain words.
