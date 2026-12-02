---
name: gtm-founder-brief
description: The founder's early-morning brief, posted to the GTM engine's Today page. Covers action items and top emails from the inbox, today's calls, bookings to log, 5 people worth connecting with, the market's news, and one idea worth learning. Use as the 7:30 am scheduled task, or when someone asks "what's my day", "morning brief", "brief me".
---

# The founder brief

The brief should take two minutes to read and leave the founder knowing exactly what matters today. It's read on a phone, so keep every item to one or two lines. Follow `CLAUDE.md`'s hard rules. Talk to the app only through `node --env-file=.env.agent tools/hq.mjs`.

## 0. Start

`GET /api/agent/context` for `today`, the team and open leads. Yesterday's brief is at `GET /api/ingest/brief?date=<yesterday>`; don't repeat its items.

## 1. Inbox (Gmail connector, read-only plus labels)

- **Action items:** emails that need the founder (a question, a deadline, a payment, a lead's reply). One line each: who, what they need, by when.
- **Top emails:** at most 5 worth reading today, one line each.
- You may add labels to sort the inbox. Never send, delete or archive unless the founder has told you which senders to archive, in `docs/guide/my-searches.md` under "Inbox rules".

## 2. Calendar (Google Calendar connector)

- **Today's calls,** with one line of context for each from the app (is it a lead? what did they ask?).
- **New bookings from leads** (booking-page emails or calendar invites): `PATCH /api/agent/leads/<id>` to "Call booked".

## 3. Five people to connect with

People in the founder's market worth knowing this week: buyers who posted something interesting, founders who just raised, operators who write well.

- Find them with free web search only, and never open LinkedIn pages.
- For each: name, role, company, why now (one line), and a connection note under 300 characters written with `/gtm-write`'s DM rules.
- The founder sends them by hand.
- They go in the brief's `founders` list (step 6). The app shows them on the Networking page, where the founder marks each as requested, connected or skipped. `founderNetwork` in the context shows which kinds they act on: lean that way.

## 4. News: two short lists, at most 5 each

- **The market:** funding, launches, rules and deadlines that change what buyers need.
- **The craft:** sales, marketing and product ideas worth stealing.

Each item gets a link and one line on why it matters to this business.

## 5. One idea and one video, on the same topic

Something the founder should get better at this week (for example cold email subject lines, or pricing a pilot). Give one short explanation, and one good video from YouTube with its length.

## 6. Post it

`POST /api/ingest/brief` with `part: "founder"`. The exact shape is in `docs/API.md` under the brief:
- `headline` and `doToday`;
- `actionItems` and `topEmails`;
- `founders` (the 5 people, each with a `note`);
- `news` (`entrepreneurial` for the craft list, `domain` for the market list);
- `lesson` and `videos`;
- `skipped`.

The lead run adds `part: "leads"` to the same day.

End with one line: action items, calls, people, news count.
