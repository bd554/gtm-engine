# 2. Setup

**The easy way:** open this folder in Claude Code and type `/gtm-setup`. Claude does every step it can, tells you exactly what to click for the rest, and keeps a checklist in `setup-progress.md`, so you can stop and continue another day. This page is the same path written out, so you know what's coming.

Total time is about 1.5 hours, spread over a day while DNS records settle.

## What you need

- A computer that can stay on during the day. The Claude runs are scheduled on it.
- [Node.js](https://nodejs.org) 20.6 or newer, and Git.
- A Claude subscription with Claude Code (Pro or Max) and the Claude desktop app.
- A GitHub account.
- A domain you own, for sending email (for example `yourcompany.com`).

## Part 1: run it on your computer (10 minutes, no accounts)

```bash
npm ci
ADMIN_EMAILS=you@yourcompany.com npm run db:setup   # a local database in ./.data
ADMIN_EMAILS=you@yourcompany.com npm run dev        # open http://localhost:3000
```

- Sign in with that email; locally the sign-in code appears on screen.
- Or open `http://localhost:3000/api/dev/login?email=you@yourcompany.com` to go straight in.
- Add fake demo data with open `http://localhost:3000/api/dev/seed-demo` (or `curl http://localhost:3000/api/dev/seed-demo`), then click around Today, Leads, Reach out and the Tool calendar.

## Part 2: fit it to your business (15 minutes)

Run `/gtm-icp`. Claude asks about:
- your buyer;
- their buying signals;
- what you deliver and your deal floor;
- your proof;
- your voice.

Then it writes three things:
- `src/config/business.ts`;
- the playbook;
- [your search list](my-searches.md) for every tool.

## Part 3: put it online (about 45 minutes)

| Step | You do | Claude does |
|---|---|---|
| 1. GitHub | `gh auth login` once | Creates your private repo and pushes |
| 2. Vercel and Neon | Sign up at vercel.com with GitHub, import the repo, then Storage → Neon → connect | Checks the deploy |
| 3. Settings | Paste the values into Vercel → Settings → Environment Variables (or run `npx vercel login` and let Claude add them without showing them) | Generates the two random keys (`INGEST_API_KEY`, `CRON_SECRET`) and tells you each value's purpose |
| 4. Resend | Sign up, add your domain, add the DNS records it shows, create an API key | Checks that the domain is verified |
| 5. Gmail sending (optional) | Google Cloud → OAuth consent screen (Internal) → OAuth client with the redirect URI Claude gives you | Tells you the exact scopes and URI |
| 6. First sign-in | Open your app's address, type your email, enter the code | Runs the redeploy |
| 7. Hourly timer | – | Sets the GitHub secrets and runs the hourly workflow once |

## Part 4: the Claude side (about 20 minutes)

1. **`.env.agent`.** Claude writes it with your app's address and key, so the skills can talk to the app. It's never committed and never printed.
2. **Connectors.** In Claude → Settings → Connectors, connect what you'll use: Gmail and Google Calendar, then any of Crustdata, TheirStack, SnitchFeed, Apollo, Hunter, Prospeo and Lusha.
3. **The credit guard** is already on in this folder. Claude maps your connectors to it and shows you `node tools/credit-guard.mjs status`.
4. **F5Bot.** Sign up free and add the keywords from your search list.
5. **Schedule the runs.** In the Claude desktop app → Scheduled tasks, with this folder:
   - `/gtm-founder-brief` at 7:30 every day;
   - `/gtm-lead-run` at 8:30 Monday to Saturday;
   - `/gtm-hourly` every hour from 7 to 23;
   - `/gtm-weekly-review` Sunday at 23:00.
6. **Watch the first run.** Run `/gtm-lead-run` by hand once while you watch Leads and Reach out fill up.

## If something breaks

| Symptom | Likely cause |
|---|---|
| `HTTP 401` from `tools/hq.mjs` | `.env.agent` has the wrong key, or Vercel's `INGEST_API_KEY` changed. Redeploy after changing a setting |
| No sign-in email | Resend domain not verified yet, or `RESEND_API_KEY` missing |
| Hourly workflow red | GitHub secrets `APP_URL` or `CRON_SECRET` missing, or they don't match Vercel |
| "Credit guard: …" | Working as intended: today's cap for that tool is used up. Raise it in Settings → Tool limits if you mean to |
| Runs didn't happen | The computer was asleep. The Tool calendar shows a red dot that day |
