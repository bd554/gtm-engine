# GTM engine: rules for Claude

Next.js 16 notes for writing code are in @AGENTS.md.

This repo is a go-to-market engine. It does five things:
- finds people who need what the owner sells (public posts, job posts, funding news, alerts);
- checks and scores each one with a fixed rulebook;
- finds a work email;
- drafts a personal message;
- tracks every lead until it's won.

Claude does the searching, reading and drafting. People do what needs a human: checking drafts, clicking Send, DMs and calls.

## Where things are

| Path | What |
|---|---|
| `src/` | The web app (Next.js + Postgres): leads, signals, Reach out, briefs, team, tool credits, the agent API |
| `src/config/business.ts` | **The one file that describes the owner's business**: who buys, what counts as a signal, what they deliver, the deal floor, the sign-off. `/gtm-icp` fills it in |
| `docs/guide/` | The manual: setup, costs, the daily loop, scoring, tuning |
| `docs/API.md` | Every API route the scheduled runs call |
| `tools/hq.mjs` | The helper every Claude run uses to talk to the app |
| `tools/credit-guard.mjs` | A hook that blocks paid tool calls past the day's budget (switched on in `.claude/settings.json`) |
| `.claude/skills/` | The skills below |

## Skills

| Skill | Use it when |
|---|---|
| `/gtm-setup` | First time: run it locally, put it online, connect the tools, schedule the runs |
| `/gtm-icp` | Fitting the engine to a business (or re-fitting it later) |
| `/gtm-lead-run` | The daily lead run (scheduled, Monday to Saturday morning) |
| `/gtm-hourly` | The hourly check: alert emails in, hot leads' emails found |
| `/gtm-founder-brief` | The early-morning founder brief: inbox, calls, people, news |
| `/gtm-write` | Writing or fixing one email, DM or public reply by hand |
| `/gtm-weekly-review` | Sunday: what worked, what to cut, what to tune |

## Talking to the app

```bash
node --env-file=.env.agent tools/hq.mjs <GET|POST|PATCH> <path> [json-file]
```

- `.env.agent` holds `GTM_URL` and `GTM_INGEST_KEY`. The helper loads them itself and never prints the key.
- For POST and PATCH, write the body to a JSON file in your scratch directory first.
- The first line of output is `HTTP <status>`. Exit code 1 means the app refused (400 or above). Exit code 2 means the call never got there.
- Start every run with `GET /api/agent/context`. It has the skip lists, open leads, follow-ups due, the playbook, today's caps and what's left of them.

## Hard rules (every run, every skill)

1. **Secrets.**
   - Never open, read, print or search `.env`, `.env.local` or `.env.agent`, and never write a key into a command, a file you show, or a message.
   - Keys go into Vercel and GitHub only by the owner, or by a command that moves them without printing them.
2. **No spending without the owner.**
   - Never buy, upgrade, start a trial or create an account.
   - Paid lookups stay inside the day's caps. The credit guard enforces this.
   - A call it blocks comes back starting "Credit guard:". Don't retry it, don't route around it (another connector, a script, Bash, or editing settings). Skip the step and say so.
3. **Nothing goes out on its own.**
   - Runs draft. A person reviews and clicks Send, posts the reply, or sends the DM by hand.
   - No sending email, posting, commenting or DMing from a run.
4. **No LinkedIn automation.** Never open linkedin.com pages, never scrape, never send connection requests or DMs. LinkedIn URLs are stored as plain text, and people send notes by hand.
5. **Contact details.**
   - Work emails come only from the email tools, or from an address the business publishes itself as its contact.
   - Never build or guess an address. No phone numbers.
6. **No invented facts.**
   - Every line in a draft must be true. Use only the numbers and claims in `company.proofPoints` in `src/config/business.ts`, and the app's playbook.
   - Mark anything you couldn't confirm as "unverified".
7. **Respect the skip lists:** the never-email list, everyone contacted in the last 365 days, and every open lead. The app checks again, and says so in each result.
8. **If something isn't available, skip it and say so.** That covers a connector that isn't connected, a trial that ended, or a page that needs a login. Don't work around it.

## Time

The engine runs on India time (IST, `+05:30`): dates are `YYYY-MM-DD` in IST. To use another time zone, change `src/lib/dates.ts` and the times in the scheduled tasks.
