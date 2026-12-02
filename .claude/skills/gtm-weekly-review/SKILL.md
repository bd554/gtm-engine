---
name: gtm-weekly-review
description: Sunday review of the GTM engine. Pulls the week's numbers per lead source (leads, tiers, emails found, replies, calls, wins, credits), finds what's working and what's wasting credits, and proposes specific changes to searches, caps and drafts for the founder to approve. Use as the Sunday night scheduled task, or when someone asks "how did this week go", "which tool works", "what should we change".
---

# Weekly review

Talk to the app only through `node --env-file=.env.agent tools/hq.mjs`. This run changes nothing by itself: it proposes, and the founder decides.

## 1. Numbers

`GET /api/agent/report?days=7` (and `?days=14` to compare with the week before). Per source:
- signals checked;
- leads by tier;
- emails found and the finder that found them;
- emails sent;
- replies;
- calls booked;
- wins;
- credits used against the plan.

## 2. What it means

Answer these in one or two lines each:

1. **The best source,** by replies and calls per credit, not by lead count.
2. **The worst source:** many leads, few replies, or many rejections. Why? Is it the search terms, the wrong buyer, or stale posts?
3. **The email finders:** which found verified emails, and which only burned lookups?
4. **The drafts:** did any style issue repeat? Did any lead type never reply? Read 5 sent emails and 5 replies.
5. **The pace:** will each tool's monthly credits last the month at this rate?
6. **The team:** who reached out, and how fast after a Hot lead came in?

## 3. Proposals (at most 5, each one specific)

For example:
- "Replace SnitchFeed search 'freelance designer needed' (40 posts, 0 leads) with 'need a packaging designer' (Reddit shows 6 asks a week)."
- "Lower Lusha's cap to 0: 12 lookups this week, 0 emails."
- "Hot leads waited 9 hours on average for an email; the hourly check could look up 3 an hour instead of 2."

Each proposal says what changes, where (`docs/guide/my-searches.md`, Settings → Tool limits, the playbook, `src/config/business.ts`), and what we expect to see next week.

## 4. Save it

- Write it to `reviews/<YYYY-MM-DD>.md` at the repo root, with the numbers table first, then the answers, then the proposals.
- If Slack is connected, post the proposals to the founder (only with their standing yes).
- Next Sunday, read last week's file first and check whether its expectations came true.

Leave the proposals for the founder to approve. Nothing changes until they say yes.
