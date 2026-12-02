---
name: gtm-lead-run
description: The GTM engine's daily lead run. It reads the app's context, handles replies, collects public asks, job posts and trigger news, scores every candidate with the app's rulebook, finds work emails within the day's credit caps, drafts personal emails into Reach out, and posts a short lead brief. Use as the scheduled Monday-to-Saturday morning task, or when someone says "run the leads", "find leads today", "morning run".
---

# The daily lead run

You research and draft; people send. Follow `CLAUDE.md`'s hard rules throughout.

The app is reached only through `node --env-file=.env.agent tools/hq.mjs`. Field lists for every call are in `docs/API.md`; read it when a call comes back 400.

Make a scratch folder `<scratch>/run` for request bodies.

## 0. Start

- `GET /api/agent/context` and save it to `<scratch>/run/context.json`. If it isn't `HTTP 200`, wait a minute and try once more. If it still fails, stop: without it you can't avoid duplicates, the never-email list or the caps.
- From the context, note:
  - `today`;
  - `settings` (caps: `capsLeftToday`, `creditPlan`, `remainingToday` for emails, `verifiedOnly`);
  - `openLeads`, `contacted`, `suppression`;
  - `followUpsDue`, `outboxDraftsWaiting`;
  - `playbook`, `lessons`, `corrections`.
- **Learn first.** `corrections` lists leads the team re-rated, rescued or rejected by hand since the last run. Read them. When a pattern repeats (for example "we keep rejecting agencies"), add one short lesson with `POST /api/agent/lessons` (see `docs/API.md`), so the hourly check learns too.

## 1. Inbox (Gmail and Calendar connectors, if connected)

- Replies to emails we sent: `POST /api/agent/outbox/<id>` with the outcome (Replied, Opted out or Bounced). Put a short reply draft in the brief; never send it.
- Bookings in the calendar from leads: `PATCH /api/agent/leads/<id>` to "Call booked".
- People reached by hand outside the app: `POST /api/ingest/contacted`, so nobody is pitched twice.

## 2. Public asks (warmest, first)

- Listener posts (SnitchFeed, AyeWatch and F5Bot) are pulled and checked by the app every hour. Look at `openLeads` with status New from those sources; they're already scored.
- Catch anything the hourly run missed:
  - search Gmail for alert emails from today;
  - post them as signals with `POST /api/ingest/signals` and `"curate": true`;
  - the app reads, scores and keeps the real asks.

## 3. Job posts and company data (paid: stay inside `capsLeftToday`)

- Use the search list in `docs/guide/my-searches.md` (made by `/gtm-icp`).
- Count before you pull: most tools have a free count or a `limit: 0` call.
- Pull only what today's cap allows.
- **TheirStack:** job titles and filters from the list, only jobs since the last run.
- **Crustdata:** job search first. Look up people for one company at a time (at most 5 people, with fields limited to name, title, company and profile URL). Never search people across an industry or a city.
- The credit guard blocks anything past the day's hard stop. If it does, skip the step and list it under `skipped`.

## 4. Triggers and gaps (free web research)

- Fresh funding and launches in the target market, from free news pages.
- A few companies that fit the buyer and have a visible gap the product fixes, found through their own websites and public directories.
- 2 to 4 leads, not more.

## 5. Score every candidate (free)

For each candidate:
- Put the text you read (post, job or page) in `signalText`.
- Fill the fact sheet from it, using the fields in `docs/API.md` under `/api/agent/score`.
- Copy every quote word for word from `signalText`. A quote the app can't find counts as not said.
- Never aim at a tier; describe what you read.

Send up to 50 at a time to `POST /api/agent/score`. It saves nothing and returns `tier`, `why`, `rejectReason` or `parkReason`, and `quotesNotFound`.

| Tier | What happens |
|---|---|
| **Hot** | Reach out today with the best draft and a named person. A live public ask gets its public reply first. |
| **Warm** | Normal outreach. |
| **Grow** | A strong company with no live need: save it as an account to grow, no pitch yet. |
| **Park** | Saved and visible, no outreach. |
| **Reject** | Not saved as a lead. Post it as a rejected signal so the team can see it and rescue it. |

Skip anyone in `contacted`, `suppression` or `openLeads`. Match on email, domain, company or signal link.

## 6. Person and email (Hot first, then Warm)

- Pick the person who decides, by company size: the founder at a small company, the function head at a bigger one.
- **Free first:** an email in the post or job listing, or on the company's own contact page.
- **Then the finders,** in the order from `docs/guide/my-searches.md`, each within its `capsLeftToday`. Before each finder's first lookup, check its balance with its own usage tool.
- **Never build or guess an address.** Record which tool found each email (`emailSource`) and its verification status (`emailStatus`).
- No email found: the lead is reached by DM or a public reply instead. The app drafts those.

## 7. Save, then draft

1. **Leads:** `POST /api/ingest/leads` (up to 50), with the facts, `signalText` and a two-line `aiSummary`. The app scores them again with the same rules; its tier is the one that counts. Read each result.
2. **Email drafts:** follow `.claude/skills/gtm-write/SKILL.md` exactly.
   - One draft per lead with an email.
   - `POST /api/ingest/outbox` with `leadId`, `toEmail`, `emailStatus`, `subject`, `body` and `notes` (tone, lead type, signal link).
   - Keep `outboxDraftsWaiting` plus today's drafts at or under `settings.remainingToday`: Hot first.
   - Rewrite any `styleIssues` with `PATCH /api/agent/outbox/<id>`.
3. **Follow-ups:** every item in `followUpsDue` gets a short follow-up draft (same rules).
4. **DMs and public replies:** `POST /api/agent/reply-draft` with `{"missing": true}`. The app drafts one for every lead we don't reach by email.
5. **Credits:** `POST /api/ingest/tool-usage`, one entry per tool you used, with `used` and the balance after. Post each once: posting twice counts twice.

## 8. The brief (last)

`POST /api/ingest/brief` with `part: "leads"`. Keep it short. People read it on a phone.

- **Numbers:** candidates checked, leads by tier, emails found, drafts waiting, credits used against each cap.
- **Do first:** the 3 to 5 Hot leads, each with one line on why.
- **Replies:** short reply drafts for anyone who answered.
- **Skipped:** every step you skipped and why (a cap reached, a connector missing, a page that needed a login).
- **One lesson:** anything the team should change (a search that only brings noise, a tool that never finds emails).

End the run with one line: leads by tier, drafts, credits, anything skipped.
