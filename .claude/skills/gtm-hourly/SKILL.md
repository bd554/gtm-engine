---
name: gtm-hourly
description: The GTM engine's hourly check. It moves new alert emails (F5Bot, Google Alerts) into the app as signals for scoring, finds work emails for brand-new Hot leads from live public asks so they get a reply within the hour, and reports in one line. Use as the hourly scheduled task (7 am to 11 pm), or when someone says "check for new posts now".
---

# The hourly check

Short and cheap: one hour's new posts. Follow `CLAUDE.md`'s hard rules. Talk to the app only through `node --env-file=.env.agent tools/hq.mjs`.

1. **Context.** `GET /api/agent/context`. Note `today`, `settings.capsLeftToday`, `openLeads` and `settings.claude.stopped`.
   - If `stopped` is set, the app has paused its own checks until midnight: post signals without curating and say so.
2. **Listeners.**
   - The app pulls SnitchFeed itself every hour through the GitHub Action. Look at `listeners` in the context: if the last pull is over 90 minutes old, say so in the report. Don't trigger it yourself.
   - AyeWatch arrives by webhook. Nothing to do.
3. **Alert emails** (Gmail connector).
   - Search for alerts from the last 2 hours, for example `from:f5bot.com newer_than:2h`, plus any alert senders in `docs/guide/my-searches.md`.
   - One email can hold several posts: make one signal per post, with the link, the author, the text and `postedAt` in IST.
   - Skip links already in `openLeads`.
4. **Post them.**
   - `POST /api/ingest/signals` with `"curate": true` (up to 200). The app reads each post, scores it with the rulebook, keeps the real asks as leads, drafts a public reply, and pings Slack for Hot ones.
   - Read the results: created, duplicate, rejected (with reason).
5. **Hot leads from the last hour get their email now.**
   - For each new Hot lead from a public ask with no email yet: find the person and email as in `/gtm-lead-run` step 6. Free sources first, then the finders within `capsLeftToday`. Never guess.
   - Found one: save it on the lead (`PATCH /api/agent/leads/<id>`).
   - Then draft the first email with `/gtm-write`'s rules and `POST /api/ingest/outbox`.
   - At most 3 lookups an hour, so the morning run keeps its share.
6. **Credits.** `POST /api/ingest/tool-usage` for any paid lookup, once.
7. **Report in one line.** Examples:
   - "Alerts: 2 emails, 6 posts → 4 new, 2 duplicates; curated: 1 Hot, 3 rejected. Emails: 1 found (Hunter, verified), 1 draft. Hunter 1 used."
   - "No new alerts. SnitchFeed last pull 40 min ago."
