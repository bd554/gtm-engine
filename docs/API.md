# GTM Engine API (for Claude's scheduled runs)

Base URL: the app's address (`APP_URL`, e.g. `https://your-app.example.com`). All bodies are JSON.

Every example below uses made-up data ("Demo" companies, `example.com` addresses). The business words in the examples (payroll, PF, the "Customer" and "Partner" sides) come from the example config in `src/config/business.ts`; yours will differ.

## Auth

| Caller | Header | Endpoints |
| --- | --- | --- |
| Claude's runs (daily brief, research) | `Authorization: Bearer <INGEST_API_KEY>` | `/api/ingest/*`, `/api/agent/*` |
| Hourly scheduler (GitHub Actions, Vercel Cron) | `Authorization: Bearer <CRON_SECRET>` | `/api/cron/*` (the ingest key also works for `/api/cron/*`, for a backup scheduler of your own) |
| Resend | Svix signature headers | `/api/webhooks/resend` |
| AyeWatch | `X-AyeWatch-Signature: sha256=<hex>` (HMAC of the raw body with AyeWatch's webhook secret, which the app reads with `AYEWATCH_API_KEY`) | `/api/webhooks/ayewatch` |
| Anyone | none | `GET /api/health` |

- `401` = missing or wrong key. `503` = the key isn't configured on the server.
- Never put keys in prompts, logs or URLs. Load them from the environment.

## Rules

1. **Nothing here sends email.** Drafts go to the Outbox. A teammate reviews them and sends them from the app (or from their own Gmail).
2. **Dates:**
   - calendar dates are `"YYYY-MM-DD"` in the team's time zone (`business.market.timezone`);
   - moments (`postedAt`) are ISO 8601 with an offset, e.g. `2030-01-15T09:15:00+05:30`.
3. **Errors:**
   - `400` means the request as a whole is malformed, and returns `{ error, issues: [{ path, message }] }`. Fix it and resend.
   - **Batch endpoints never fail the whole batch for one bad item.** Each item gets its own `status` and `reason`, so read `results` every time.
4. **No retries after a `200`.** Resending is safe for leads, signals, the brief, outbox drafts, Contacted rows and outbox outcomes, because duplicates are detected. Tool usage and activity have no duplicate check, so posting those twice counts twice.
5. **Copy rules for drafts:** the company, its tagline, the sender's sign-off, the voice and the banned phrases are in `src/config/business.ts` (`business.company`, `business.sender`, `business.voice`). Links you put out are the sender's page (`/hi/<first name>`), which carries `business.company.signupUrl` and the booking link. If `settings.requireOptOut` is true, every email must also contain `settings.optOutLine`.

## Recommended morning sequence

1. `GET /api/agent/context`. Load the open leads, follow-ups due, never-email list, everyone contacted in the last 365 days, the playbook, today's send room, the credit plan and what the hourly listeners did.
2. Replies and outcomes from Gmail:
   - `POST /api/agent/outbox/:id` with `Replied`, `Opted out` or `Bounced` for each sent email that got an answer;
   - `POST /api/ingest/contacted` for anyone reached outside the Outbox (a LinkedIn note, a public reply).
3. Research with your connectors (Gmail, job and company databases, alert emails...). Skip anyone in `suppression` or `contacted`, and any lead already in `openLeads`. Match on email, company or `signalLink`.
4. `POST /api/agent/score` to check a candidate's tier before you spend a paid lookup on it.
5. `POST /api/ingest/signals`: raw public asks you found but did not curate yourself (add `curate: true` to have the app curate them), and the candidates you dropped (`decided: "rejected"`), so the team sees them.
6. `POST /api/ingest/leads`: leads you curated, with their fact sheet (`facts`) and an email where you found one.
7. `GET /api/agent/leads/:id` to read a lead in full, and `PATCH /api/agent/leads/:id` to update it (the person, an email you found, the next step, a status).
8. `POST /api/ingest/outbox`: drafts for new leads (`First email`) and for `followUpsDue` with a `followUpType`. Keep the total at or below `settings.remainingToday`.
9. `POST /api/ingest/tool-usage`: the credits you spent.
10. `POST /api/ingest/activity`: manual outreach counts, if the team reported any.
11. `POST /api/agent/lessons` when the team's `corrections` show a pattern the post check keeps getting wrong.
12. `POST /api/ingest/brief` with `part: "leads"`: last, with the counts from the steps above in `content.leads`. The morning founder brief posts its own `part: "founder"` (inbox, calendar, people, news, lesson, video).

---

## GET /api/agent/context

Response (trimmed):

```json
{
  "today": "2030-01-15",
  "settings": {
    "dailyCap": 50, "sentToday": 3, "remainingToday": 47,
    "optOutLine": "If this isn't relevant, just reply 'no' and I won't email again.",
    "requireOptOut": false, "verifiedOnly": true, "maxBouncesPerDay": 3, "signalMaxAgeHours": 72,
    "emailFinderOrder": ["prospeo", "hunter", "apollo"],
    "toolDailyCaps": { "crustdata": 4, "theirstack": 10, "apollo": 5, "hunter": 2, "prospeo": 4, "lusha": 1 },
    "capsLeftToday": { "crustdata": 3, "theirstack": 10, "apollo": 5, "hunter": 2, "prospeo": 4, "lusha": 1 },
    "creditPlan": { "tolerancePct": 5, "tools": { "crustdata": { "target": 4, "stopAt": 4.2, "usedToday": 1, "leftToday": 3 } }, "note": "..." },
    "claude": { "dailyBudgetUsd": 1, "spentTodayUsd": 0.42, "monthlyBudgetUsd": 20, "spentMonthUsd": 1.8, "stopped": null }
  },
  "toolUsage": {
    "today": { "crustdata": 1, "anthropic": 0.42 },
    "last7Days": { "crustdata": 9, "apollo": 6, "theirstack": 40, "anthropic": 1.8 },
    "thisMonth": { "crustdata": 9, "apollo": 6, "theirstack": 40, "anthropic": 1.8 }
  },
  "openLeads": [
    { "id": 15, "side": "client", "name": "Demo Priya", "company": "Demo Clinics", "email": "priya@example.com",
      "emailStatus": "Verified", "status": "MQL", "tier": "Hot", "nextStep": "Send first email", "nextDate": "2030-01-16",
      "source": "SnitchFeed", "signalLink": "https://www.linkedin.com/posts/...", "createdAt": "2030-01-15T02:10:00.000Z" }
  ],
  "followUpsDue": [
    { "id": 3, "side": "client", "name": "Demo Neha", "company": "Demo Foods", "email": "neha@example.com", "status": "Contacted",
      "nextStep": "Follow-up 1 if no reply", "nextDate": "2030-01-15", "contactedOn": "2030-01-12", "channel": "Email",
      "lastEmail": { "id": 12, "type": "First email", "subject": "Payroll across four kitchens", "sentOn": "2030-01-12" },
      "followUpType": "Follow-up 1" }
  ],
  "suppression": [{ "kind": "email", "value": "nope@example.com" }, { "kind": "domain", "value": "spam.example" }],
  "contacted": [{ "email": "neha@example.com", "company": "Demo Foods", "side": "client", "contactedOn": "2030-01-12", "channel": "Email", "outcome": "No reply", "leadId": 3 }],
  "playbook": [{ "kind": "lead_type", "title": "Outgrew spreadsheets", "side": "Customer", "howToSpot": "...", "theirPain": "...", "answer": "...", "howToSay": "...", "personalise": "...", "body": "" }],
  "channels": ["LinkedIn content", "SnitchFeed", "Cold email", "..."],
  "channelStatus": [{ "name": "SnitchFeed", "status": "Active" }],
  "outboxDraftsWaiting": 5,
  "outboxDrafts": [{ "id": 8, "leadId": 15, "toEmail": "priya@example.com", "type": "First email", "draftedOn": "2030-01-15" }],
  "listeners": {
    "signalsLast24h": { "snitchfeed": { "lead": 2, "rejected": 9 }, "f5bot": { "new": 3, "rejected": 1 } },
    "waitingToCurate": 3,
    "lastRun": { "id": 41, "status": "ok", "startedAt": "2030-01-15T02:07:03.000Z", "finishedAt": "2030-01-15T02:07:31.000Z",
                 "stats": { "fetched": 12, "inserted": 3, "curated": 3, "leads": 1, "rejected": 2, "duplicates": 0, "errors": 0, "ms": 21450 },
                 "error": null }
  }
}
```

What the lists hold:
- `openLeads` excludes won stages (Won, Onboarded, First deal), Parked, Lost and archived leads. It holds at most 500, most recently updated first. `createdAt` says when the lead was added. For every other field of one lead, use `GET /api/agent/leads/:id`.
- `followUpsDue` holds open leads whose `nextDate` is today or earlier. That includes to-dos a teammate set, not only emails.
  - `lastEmail` is the last email sent to the lead (with its Outbox `id`), or `null`.
  - `followUpType` is the email to draft: `"Follow-up 1"`, `"Follow-up 2"` or `null`. It is `null` when the item isn't an email follow-up: a to-do, a lead that isn't at Contacted any more, or a lead whose last follow-up already went out.
  - Client-side leads get two follow-ups and the second side (stored as `freelancer`) one. When the last one is sent, the app clears the lead's next step and date, so the lead leaves this list.
- `suppression` kinds:
  - `email`: a lower-case address;
  - `domain`: a bare domain, which blocks every address there;
  - `company`: a normalised company name.
- `contacted` rows carry `leadId` when they're linked to a lead.
- Daily caps (Settings → Tool limits):
  - `settings.toolDailyCaps`: the most each lead tool may use in one day, in its own unit (TheirStack counts jobs). A tool that isn't listed has no daily cap.
  - `settings.capsLeftToday`: what's left of today's target after what `POST /api/ingest/tool-usage` already logged today (Hunter verifications count toward Hunter). Spend no more than this, and log what you spend.
  - `settings.creditPlan`: each tool's target for today (the smaller of its daily cap and what's left in its billing period ÷ the run days left) and a hard stop (`stopAt`, the target plus `tolerancePct`). Never pass `stopAt`.
  - `settings.claude`: the app's own Claude API spend (curation, reply drafts, screenshots) against its daily and monthly budgets. `stopped` says why new Claude calls are paused, or is `null`.
- `toolUsage`: credits logged per tool for today, the last 7 days and this calendar month.
- `listeners` is what the hourly run and the signals posted to the app did:
  - `signalsLast24h`: signals received in the last 24 hours, by source and then by status (`new`, `lead`, `rejected`, `duplicate`, `error`);
  - `waitingToCurate`: every signal still at `new`;
  - `lastRun`: the latest hourly listener run, or `null` if there hasn't been one.
- `corrections`: hand changes the team made since the last run (score, domain, status), each with what the post check said at the time. `rescuedPosts`: rejected posts a teammate turned into leads in the last 7 days. `lessons`: the post check's current lessons.
- `growAccounts`: accounts to grow (strong-fit businesses with no ask yet): the daily target, how many are open and added today, and which have no email.
- `reachedOutYesterday`: leads moved to Contacted yesterday, by who did it.
- `emailOpens`: open counts for emails sent since open tracking started (a rough signal; a reply is the real proof).
- `prospeo`: whether the Prospeo key is set and works, and the credits left.
- `team`: each teammate's name, role, sending address, sign-off title and booking link (`""` = the default sender's).
- `claimedNotMarked`: DMs a teammate picked up 3 to 30 hours ago and hasn't marked Done.
- `founderNetwork` (for the morning founder brief's people suggestions):
  - `byStatus`: how many suggestions are in each status (`suggested`, `requested`, `connected`, `talked`, `skipped`);
  - `actedOn`: the latest 40 suggestions the team requested, connected with, talked to or skipped, newest first, with `name`, `company`, `role`, `location`, `why`, `status` and `briefDate`. Lean towards the kinds they connect with, away from the kinds they skip;
  - `suggestedLast60Days`: `name`, `company` and `linkedinUrl` of everyone suggested in the last 60 days. Never suggest them again.

## The fact sheet (scoring v2)

Claude never scores a lead. It fills in a fact sheet from the post, with quotes copied word for word, and the one rulebook in `src/lib/score.ts` turns the facts into a tier. The values each fact may take come from `business.scoring` in `src/config/business.ts`.

| Fact | What it holds |
| --- | --- |
| `service` | One of the names in `business.services`, or `""` when it can't tell. |
| `serviceAsked` | What they want, in their words (a few words). |
| `buyer` | A key from `business.scoring.buyers` (example: `growing`, `startup`, `small`, `enterprise`, `advisor`, `individual`, `unknown`). |
| `posterRole` | A key from `business.scoring.posterRoles` (example: `founder`, `hr`, `finance`, `recruiter`, `other`, `unknown`). |
| `dealShape` | A key from `business.scoring.dealShapes` (example: `first_tool`, `switch`, `add_on`, `full_time`, `unknown`). |
| `askType` | A key from `business.scoring.askTypes` (example: `direct_ask`, `recommendation`, `complaint`, `hiring`, `trigger`, `none`). |
| `budget` | The lowest budget the post states, in `business.market.currency`, for `business.budgetPeriod`; `null` when not stated. |
| `budgetQuote`, `scopeQuote`, `deadlineQuote`, `repeatQuote`, `payEvidenceQuote`, `stackedQuote` | Words copied from the post that show the budget, the scope, a deadline or urgency, repeat need, proof they can pay, and a second signal. `""` when the post doesn't say it. |
| `replies` | The number of comments or applicants the post shows, or `null`. |
| `redFlags` | Any keys from `business.scoring.redFlags` (example: `seller`, `competitor`, `recruiter`, `job_seeker`, `free_only`, `solved`). |
| `inMarket` | `yes`, `likely`, `unclear` or `no`: is the poster in `business.market`? |

- A quote that doesn't appear in the post text counts as unknown, so a fact can't be talked up.
- Unknown words become `unknown` / `none` rather than failing the lead.
- **Gates** reject the lead outright: `inMarket` is `no`, the service is outside the radius (`business.outsideWork`), any red flag, or the post is older than `business.scoring.maxAgeDays` for its ask kind.
- **Fit** (0-100 → grade A-D): the service ring, the buyer, the budget (by `business.scoring.budgetTiers`) or proof they can pay, the deal shape, repeat need, and a penalty when the market is unclear.
- **Intent** (0-100 → level 1-4): the ask type, scope, deadline, a stated budget, the post's age, a second signal, and a penalty for a crowded post.
- **Tier** from the grid: Hot, Warm, Grow (an account to grow: no pitch yet) or Park. A full-time hire is never Hot. A stated budget under `business.minDealSize` parks the lead.

## POST /api/agent/score

Scores fact sheets with the rulebook without saving anything, so a run knows the tier before it spends a paid lookup. Free: no Claude call.

```json
{ "items": [{
  "facts": { "service": "Payroll", "serviceAsked": "payroll software", "buyer": "growing", "posterRole": "hr",
             "dealShape": "first_tool", "askType": "recommendation", "budget": null, "budgetQuote": "",
             "scopeQuote": "payroll and PF for 80 people", "deadlineQuote": "before April", "repeatQuote": "",
             "payEvidenceQuote": "", "stackedQuote": "", "replies": 4, "redFlags": [], "inMarket": "yes" },
  "text": "Any payroll software you'd recommend? We need payroll and PF for 80 people before April. Pune office.",
  "postedAt": "2030-01-15"
}] }
```

- `items`: 1 to 50. `text` is the post or job text the quotes were copied from. `postedAt` is an ISO date-time or `YYYY-MM-DD` (missing = found today). `stacked: true` adds the second-signal bonus.

Response: `{ "results": [{ "index": 0, "tier": "Hot", "grade": "A", "level": 1, "fitPoints": 80, "intentPoints": 75, "why": "A1 Hot: ...", "quotesNotFound": [] }] }`. Rejected items carry `rejectReason`; parked ones `parkReason`. `quotesNotFound` lists quotes that aren't in `text`.

## POST /api/ingest/leads

Limits: 1 to 50 leads per request.

**Fields:**
- `side` (`"client"` or `"freelancer"`; shown in the app as `business.sides.*.label`) is the only required field. Every other field is optional.
- A lead also needs at least one of: `name`, `company`, `email`, `signalLink`, `profileLink`.
- `facts`: the fact sheet above. With it, the engine scores the lead with the rulebook and `fit` / `signal` are ignored. A lead the rules reject is not saved: it comes back as `rejected` with the reason, and is listed in Leads → Rejected → Rejected posts.

**Values the server corrects or checks:**
- Long text is cut to length rather than rejected (for example, `signalText` keeps 4,000 characters).
- `domain` is matched to the lead domains without regard to case (the service groups in `business.services`, then Other). Anything else becomes `"Other"`. Without a domain, it is filled in from `facts.service`.
- `fit` and `signal` (for leads sent without facts) must be whole numbers from 0 to 3. `score` is computed by the server.
- An `email` that isn't a valid address makes the item `invalid`. Leave it out if you don't know it.
- `status` must be valid for the side. Otherwise the lead starts at `New` (client side) or `Found` (the other side).

```json
{
  "notify": true,
  "allowContacted": false,
  "leads": [{
    "side": "client", "name": "Demo Priya", "company": "Demo Clinics", "role": "HR lead", "city": "Pune",
    "website": "demo-clinics.example.com", "source": "Job search", "signalType": "Job post",
    "signalLink": "https://jobs.example.com/123", "signalText": "We're hiring a payroll executive for our 120-person clinic chain...",
    "signalDate": "2030-01-14", "email": "priya@example.com", "emailStatus": "Verified", "emailSource": "Hunter",
    "painPoint": "Outgrew spreadsheets", "tone": "straight",
    "aiSummary": "Clinic chain hiring a payroll executive; the software could take most of that work.",
    "facts": { "service": "Payroll", "serviceAsked": "payroll executive", "buyer": "growing", "posterRole": "hr", "dealShape": "full_time",
               "askType": "hiring", "budget": null, "budgetQuote": "", "scopeQuote": "", "deadlineQuote": "", "repeatQuote": "",
               "payEvidenceQuote": "120-person clinic chain", "stackedQuote": "", "replies": null, "redFlags": [], "inMarket": "yes" },
    "nextStep": "Send first email", "nextDate": "2030-01-16", "notes": ""
  }]
}
```

**Other fields you can send:** `stack`, `agency`, `agencyQuote` (a whole number, in `business.market.currency`), `portfolio`, `profileLink`, `channel`, `contactedOn`, `wonOn`, `status`, `fit`, `signal`, `track` (`"Account to grow"` for a strong-fit business with no ask yet), `repeatPotential` (`Monthly`, `Occasional`, `One-off`).

**Request options:**
- `notify: false` stops the Slack ping.
- `allowContacted: true` adds the lead even if the person or company is on the Contacted list.

Response:

```json
{
  "results": [
    { "index": 0, "status": "created", "leadId": 42, "tier": "Warm", "why": "A2 Warm: ..." },
    { "index": 1, "status": "duplicate", "leadId": 1, "reason": "Same email as lead #1" },
    { "index": 2, "status": "suppressed", "reason": "On the never-email list: Opted out (email: nope@example.com)" },
    { "index": 3, "status": "already_contacted", "reason": "Already contacted on 2030-01-12 by Email (No reply)" },
    { "index": 4, "status": "rejected", "reason": "Selling, not buying." },
    { "index": 5, "status": "invalid", "reason": "side: Invalid option: expected one of \"client\"|\"freelancer\"" }
  ],
  "created": 1, "duplicates": 1, "suppressed": 1, "alreadyContacted": 1, "rejected": 1, "invalid": 1, "errors": 0
}
```

**Duplicate rule:** two leads are the same if they share the post link (ignoring `?query`), or the email on the same side, or the profile link, or the side + company + name.

## POST /api/ingest/signals

Limits: 1 to 200 signals per request. Use this for raw public asks (an F5Bot or AyeWatch alert, a Google Alert) that the app should curate. A signal is stored once per `source` + `externalId`; a repeat is counted as `skipped`.

```json
{
  "curate": true,
  "signals": [{
    "source": "f5bot", "platform": "reddit", "externalId": "t3_abc123",
    "url": "https://www.reddit.com/r/example/comments/abc123/...", "author": "u/someone",
    "authorUrl": "https://www.reddit.com/user/someone", "title": "Payroll software for a 60-person team?",
    "text": "We run payroll on Excel and PF filings keep slipping. What do you use?", "postedAt": "2030-01-15T07:40:00+05:30",
    "query": "payroll software", "sourceScore": 0.8, "raw": { "any": "json" }
  }]
}
```

**Fields:**
- `source` is one of: `snitchfeed`, `f5bot`, `ayewatch`, `google-alerts`, `manual`, `crustdata`, `theirstack`, `news`, `research`, `other`.
- `platform` is one of: `linkedin`, `reddit`, `x`, `hn`, `web`, `other`. `twitter` is accepted and stored as `x`.
- `sourceScore` is 0 to 1. A score from 0 to 100 is accepted and scaled.
- `raw` is optional and must be 20 KB or less; anything larger is dropped.
- `decided: "rejected"` with a `verdict` stores the item as already rejected and never curates it. The daily lead run uses this for candidates it dropped, so the team sees them in Leads → Rejected.

Response:

```json
{ "inserted": 1, "skipped": 0, "invalid": 0, "invalidItems": [],
  "curation": { "processed": 1, "leads": 1, "rejected": 0, "duplicates": 0, "errors": 0 } }
```

**Curation:**
- With `curate: true`, the app curates up to `listeners.maxPerRun` new signals, newest first, in about 45 s.
- Anything left over is picked up by the next hourly run.
- Signals older than `signalMaxAgeHours` are rejected as "Too old".
- When the Claude API key isn't set on the server, `curation.skippedReason` says so, and the signals wait.

## POST /api/ingest/outbox

Limits: 1 to 50 drafts per request. Every draft is stored as status `Drafted` with today's date. **Nothing is sent.**

```json
{
  "items": [{
    "leadId": 42, "side": "client", "name": "Demo Priya", "company": "Demo Clinics",
    "toEmail": "priya@example.com", "emailStatus": "Verified", "type": "First email",
    "subject": "Payroll for the new branches",
    "body": "Hey Priya,\n\n...\n\nYour Name\nFounder, Acme Payroll",
    "notes": "Angle: outgrew spreadsheets"
  }]
}
```

**Fields:**
- `type` is one of: `First email`, `Follow-up 1`, `Follow-up 2`, `Reply`.
- `emailStatus` is one of: `Verified`, `Unverified`, `Invalid`, `None`. The default is `Unverified`.
- `subject` is limited to 300 characters and `body` to 10,000. The body is plain text, with links written as `[words](https://...)`.

**A draft is skipped (not stored) when:**
- the address or company is on the never-email list (`suppressed`);
- the same address and type was already drafted today (`duplicate`);
- it's a `First email` to an address that already got one (`already_emailed`). Draft a follow-up instead.
- the `leadId` doesn't exist (`invalid`).

Response:

```json
{
  "results": [
    { "index": 0, "status": "drafted", "outboxId": 8 },
    { "index": 1, "status": "drafted", "outboxId": 9, "warning": "Address is Unverified, not Verified." },
    { "index": 2, "status": "suppressed", "reason": "On the never-email list: Opted out (email: nope@example.com)" },
    { "index": 3, "status": "duplicate", "outboxId": 1, "reason": "Already in the Outbox today (#1)." }
  ],
  "drafted": 2, "skipped": 2, "invalid": 0
}
```

A `warning` means the draft is stored, but sending would refuse it as it stands. Possible warnings:
- the address is not Verified;
- the opt-out line is missing (only when `requireOptOut` is on);
- the subject is empty.

A drafted item may also carry `styleIssues`: lines that make it read like a template. Rewrite the draft with `PATCH /api/agent/outbox/:id`.

## GET /api/agent/leads/:id

Reads one lead in full. Use it before drafting for a lead that came from the listeners, because `openLeads` carries only a few fields.

Response:

```json
{
  "lead": { "id": 15, "side": "client", "name": "Demo Priya", "company": "Demo Clinics", "role": "HR lead", "city": "Pune",
            "website": "demo-clinics.example.com", "domain": "Payroll", "source": "SnitchFeed", "signalType": "Public ask",
            "signalLink": "https://...", "signalText": "Any payroll software you'd recommend?...", "signalDate": "2030-01-14",
            "fit": 3, "signal": 3, "score": 6, "tier": "Hot", "email": "", "emailStatus": "None", "painPoint": "Outgrew spreadsheets",
            "tone": "straight", "aiSummary": "...", "status": "New", "nextStep": "", "nextDate": null, "notes": "...",
            "createdAt": "...", "updatedAt": "...", "...": "every other lead field" },
  "events": [{ "id": 90, "type": "created", "fromStatus": null, "toStatus": "New", "body": "Added. ...", "actor": "claude", "createdAt": "..." }],
  "outbox": [{ "id": 8, "type": "First email", "status": "Sent", "toEmail": "priya@example.com", "emailStatus": "Verified",
               "subject": "...", "draftedOn": "2030-01-15", "sentAt": "...", "error": null }]
}
```

- `events` is the lead's timeline: the last 20, newest first.
- `outbox` is every email drafted or sent to the lead: the last 20, newest first. Use an `id` here for `POST /api/agent/outbox/:id`.
- The reply is a `404` when the lead doesn't exist, and a `400` when the id isn't a positive whole number.

## PATCH /api/agent/leads/:id

Updates one lead. Send any of these fields:
- the funnel: `status`, `note`, `nextStep`, `nextDate`;
- the email: `email`, `emailStatus`, `emailSource`;
- the details: `name`, `role`, `company`, `city`, `website`, `profileLink`, `channel`, `domain`, `fit`, `signal`, `painPoint`, `tone`, `aiSummary`;
- `replyDraft`: the public reply to the lead's post, for a teammate to post by hand (3,000 characters at most);
- `track` (`"Account to grow"`, or `""` back to Leads) and `repeatPotential`;
- `secondSignal`: `{ link, quote }`, a second, separate signal for the same company (a funding story, another post). It re-scores the lead with the stacking bonus.

```json
{ "status": "MQL", "note": "Checked their careers page: hiring in two states.", "nextStep": "Send first email",
  "nextDate": "2030-01-16", "email": "priya@example.com", "emailStatus": "Verified", "emailSource": "Hunter",
  "name": "Demo Priya Shah", "role": "HR lead", "painPoint": "Outgrew spreadsheets", "tone": "straight" }
```

**Values:**
- `status` must exist for the lead's side, or the reply is a `400` that lists the allowed statuses:
  - client side: New, MQL, Contacted, Replied, Call booked, Demo done, Won, Parked, Lost;
  - the other side (`freelancer`): Found, Contacted, Replied, Call done, Applied, Approved, Onboarded, First deal, Parked, Lost.
- `domain` must be one of the lead domains (case doesn't matter), or the reply is a `400` that lists them. `""` clears it.
- `fit` and `signal` are whole numbers from 0 to 3. A lead scored by the v2 rules keeps its score: `fit` / `signal` sent for it are ignored with a warning. For older leads the score is worked out again as fit + signal.
- `tone` is `"playful"`, `"straight"` or `""`.
- Text that is too long is a `400`, not cut: `name` and `role` 120 characters, `company` 160, `city` 80, `website` 300, `profileLink` 500, `channel` and `emailSource` 80, `painPoint` 120, `aiSummary` 1,000, `nextStep` 300, `note` 4,000.
- `nextDate: null` or `""` clears the date. `""` clears any text field, `email` included.
- Changing the name, company or email doesn't change how the app spots duplicates of this lead.

Response: `{ "ok": true, "lead": { ...full lead row... }, "changed": ["name", "role"], "warnings": ["..."] }`.

`changed` lists the fields that really changed (an empty list when every value was the same). `warnings` appears when there is something to know:
- the new email, company or website puts the lead on the never-email list;
- the status was already set.

The reply is a `404` when the lead doesn't exist.

## POST /api/agent/leads/:id/reached-out

Someone on the team reached this lead outside the GTM engine (a scheduled check saw an email in Gmail's Sent folder, or a DM was sent by hand). Nothing is sent.

```json
{ "by": "teammate@example.com", "method": "Email", "note": "Sent from Gmail.", "subject": "Payroll for the new branches" }
```

It does what "Done" does for that teammate: moves the lead to Contacted with a follow-up date, records it on the never-pitch-twice list, makes them the owner if nobody is, and skips any email draft still waiting for the lead. A lead already past New / MQL is left as it is (`alreadyContacted`).

## POST /api/agent/outbox/:id

Records what happened to an email that was sent from the Outbox. It does exactly what the **Replied**, **Opted out** and **Bounced** buttons in the Outbox do. Nothing is sent.

```json
{ "status": "Replied", "note": "Asked how the data move works." }
```

| `status` | Allowed when the email is | What happens |
| --- | --- | --- |
| `Replied` | Sent | The email becomes Replied. Follow-up drafts to the person are skipped. Their Contacted outcome becomes Replied. The lead moves to Replied (if it was earlier in the funnel, or Parked) with a timeline note, and "…if no reply" next steps become "Reply to their email", due today. Slack gets the reply ping. |
| `Opted out` | Sent or Replied | The email becomes Opted out. The address goes on the never-email list. Every draft to the person is skipped. Their Contacted outcome becomes Not interested. The lead becomes Lost, with its next step and date cleared. |
| `Bounced` | Sent | The email becomes Bounced. The address goes on the never-email list. Every draft to the person is skipped. Their Contacted outcome becomes Bounced. The lead keeps its stage, gets a note, its email status becomes Invalid, and an email follow-up step is cleared. |

- `note` (up to 2,000 characters) is added to the lead's timeline note, e.g. what they said.
- Find the email's `id` in `followUpsDue[].lastEmail.id` (context) or in `outbox` (`GET /api/agent/leads/:id`).
- Sending the same outcome again is safe: the reply says `"alreadyHandled": true` and nothing changes.

Response: `{ "ok": true, "outboxId": 12, "status": "Replied", "leadId": 3, "lead": { "id": 3, "status": "Replied", "nextStep": "Reply to their email", "nextDate": "2030-01-16", "emailStatus": "Verified" } }`.

Errors:
- `400`: `status` isn't one of the three;
- `404`: no Outbox email with that id;
- `409`: the email isn't in a state the outcome applies to, for example `Replied` on a draft.

## PATCH /api/agent/outbox/:id

Rewrites a draft that is still `Drafted`: `{ "subject"?: string, "body"?: string }`, for example after the ingest reply listed `styleIssues`. Returns the draft's remaining style issues.

## POST /api/agent/outbox/:id/sent

A draft someone opened in Gmail did go out (you saw it in Gmail's Sent folder, or the person replied), but nobody clicked "I sent it". Records it exactly as "I sent it" would, as the person who opened it: Sent, lead Contacted, follow-up dates, timeline. Only for drafts opened in Gmail. Nothing is sent; safe to repeat. Body (optional): `{ "note": "..." }`.

## POST /api/ingest/contacted

Limits: 1 to 200 entries per request. Adds people to the Contacted list, the "never pitch twice" list. Use it for outreach outside the Outbox (a LinkedIn note sent by hand, a public reply) and to import an older list. Emails sent from the Outbox are added by the app itself.

```json
{
  "entries": [
    { "side": "client", "company": "Demo Clinics", "website": "demo-clinics.example.com", "person": "Demo Priya", "email": "priya@example.com",
      "contactedOn": "2030-01-15", "channel": "LinkedIn note", "outcome": "No reply", "notes": "", "leadId": 15 },
    { "side": "client", "company": "Demo Foods", "person": "Demo Neha", "channel": "Public reply", "outcome": "Not interested" },
    { "side": "client", "email": "old@example.com", "contactedOn": "2029-12-02", "channel": "Email", "suppress": true }
  ]
}
```

**Fields:**
- `side` (`"client"` or `"freelancer"`) is required, plus at least one of `company`, `person` or `email`.
- `contactedOn` is a `YYYY-MM-DD` date, today or earlier. It defaults to today.
- `channel` is one of: Email + LinkedIn note, Email, LinkedIn note, Public reply, Contact page, Call, WhatsApp (case doesn't matter).
- `outcome` is one of: No reply, Replied, Call booked, Won, Not interested, Bounced, or `Opted out` (stored as Not interested). It defaults to No reply.
- `leadId` links the row to a lead. Without it, the app links the lead with the same email (or, on the client side, the same company) on that side.
- An `email` that isn't a valid address makes the entry `invalid`.

**Repeats:** an entry is a `duplicate` (not added again) when the same email was already logged on the same date, or, with no email, the same company and person on the same date.

**The never-email list:** with `suppress: true`, or an outcome of Not interested, Opted out or Bounced, the person also goes on the never-email list:
- their email;
- or, on the client side with no email, their company (normalised);
- a bounce only blocks an email address, never a company.

The reason recorded is the outcome (`Not interested`, `Opted out`, `Bounced`), or `Manual` for `suppress: true` alone. This also happens for a duplicate, so resending with `suppress: true` still blocks the person.

Response:

```json
{
  "results": [
    { "index": 0, "status": "added", "contactedId": 31, "leadId": 15 },
    { "index": 1, "status": "added", "contactedId": 32, "leadId": null, "neverEmail": [{ "kind": "company", "value": "demo foods", "added": true }] },
    { "index": 2, "status": "duplicate", "contactedId": 7, "leadId": null, "neverEmail": [{ "kind": "email", "value": "old@example.com", "added": false }], "reason": "Already on the Contacted list for 2029-12-02." }
  ],
  "added": 2, "duplicates": 1, "invalid": 0, "neverEmailAdded": 1
}
```

`neverEmail[].added` is `false` when the entry was already on the list.

## POST /api/ingest/brief

Posts the day's brief, as a `BriefPayload` (see `src/lib/brief-types.ts`). There is one brief per date. Every section is optional.

**Two parts.** Two morning runs write one brief:
- the founder brief posts `"part": "founder"`: action items, top emails, today's calls, the lesson, founders, the video, news and its own `skipped` lines;
- the daily lead run posts `"part": "leads"`: the headline, do-today lines, lead action items, `content.leads` and its own `skipped` lines.

Each part is stored on its own, and the brief shown is the two combined: the lead run's headline wins; do-today lines are the lead run's first, then the founder brief's; action items are sorted high priority first; lists are joined without repeats and cut to the limits below. Posting a part again replaces only that part. A post with no `part` replaces the whole brief.

```json
{
  "date": "2030-01-15",
  "summary": "One paragraph for the archive list.",
  "content": {
    "headline": "Reply to Demo Karthik, then send today's 6 drafts.",
    "doToday": ["Send 6 drafts in Reach out", "Call Demo Aisha at 11"],
    "actionItems": [{ "text": "Reply to Demo Karthik about pricing", "from": "Gmail: Demo Karthik", "link": "https://mail.google.com/...", "due": "2030-01-15", "priority": "high" }],
    "topEmails": [{ "from": "Demo Karthik (Demo Studio)", "subject": "Re: payroll setup", "why": "Warm reply, wants a demo.", "link": "", "needsReply": true }],
    "lesson": { "kind": "marketing", "title": "...", "body": "...", "tryThis": "...", "sources": [{ "title": "...", "url": "https://..." }] },
    "founders": [{ "name": "...", "company": "...", "role": "Founder", "linkedinUrl": "https://www.linkedin.com/in/...", "location": "Pune", "why": "...", "note": "..." }],
    "videos": [{ "title": "...", "url": "https://www.youtube.com/watch?v=...", "channel": "...", "durationMin": 18, "why": "...", "topic": "Product" }],
    "news": { "entrepreneurial": [{ "title": "...", "source": "...", "url": "https://...", "summary": "..." }], "domain": [] },
    "leads": { "clientsAdded": 4, "freelancersAdded": 0, "emailsDrafted": 6, "followUpsDue": 1, "publicReplies": 1, "crustdataCreditsUsed": 3, "notes": "..." },
    "skipped": ["AyeWatch: no alert emails today."]
  }
}
```

**Limits:**

| Section | At most |
| --- | --- |
| `doToday` | 15 |
| `actionItems` | 30 |
| `topEmails` | 15 |
| `founders` | 10 |
| `videos` | 10 |
| news per list | 10 |
| `skipped` | 20 |

**What else happens:**
- `date` defaults to today in the team's time zone.
- Videos are added to the library, one per URL; each keeps the date of the earliest brief it appeared in.
- Founders are added to the network, one per LinkedIn URL (or per name + company when there's no URL).
- A new brief for today sends one Slack line, and so does the lead run's part the first time it lands on today's brief.

Response:

```json
{ "ok": true, "date": "2030-01-15", "part": "leads", "replaced": true, "videosAdded": 0, "foundersAdded": 0, "notified": true }
```

`part` is `"whole"` for a post without one. `GET` returns the combined brief; its `content._parts` holds the two parts as posted.

**Reading a brief back:** `GET /api/ingest/brief?date=YYYY-MM-DD` (the date defaults to today). It returns `{ date, summary, content, createdBy, createdAt, updatedAt }`, or a `404` when there is no brief for that date.

## POST /api/ingest/tool-usage

Limits: 1 to 50 entries per request. Records credits spent, one row per entry.

```json
{ "entries": [
  { "tool": "crustdata", "used": 4, "balanceAfter": 92, "notes": "2 people searches" },
  { "date": "2030-01-14", "tool": "hunter_verify", "used": 1.5 }
] }
```

**Fields:**
- `tool` is a lower-case key: `crustdata`, `apollo`, `hunter`, `hunter_verify`, `prospeo`, `lusha`, `theirstack`, `snitchfeed`, `anthropic`.
- `date` defaults to today.

Response: `{ "ok": true, "inserted": 2, "ids": [5, 6] }`.

## POST /api/ingest/activity

Limits: 1 to 50 entries per request. Records manual outreach counts.

```json
{ "entries": [{ "date": "2030-01-15", "side": "client", "channel": "LinkedIn DMs", "reachedOut": 6, "replies": 1, "callsBooked": 0, "notes": "" }] }
```

**Fields:**
- `channel` is a Channels name. `context.channels` lists them.
- `reachedOut`, `replies` and `callsBooked` are whole numbers. Each defaults to 0.

Response: `{ "ok": true, "inserted": 1, "ids": [4] }`.

## GET and POST /api/agent/lessons

Lessons for the post check, learned from the team's hand corrections. The daily lead run reads `corrections` in the context, turns any pattern into a short rule and saves the whole list here; the hourly post check reads it. People edit the same list in Settings.

- `GET` → `{ "lessons": ["..."] }`.
- `POST { "lessons": ["2030-01-15: a CA firm asking for its clients is a partner lead, not a customer."] }` replaces the list: at most 15, each 5 to 300 characters, newest first, each starting with its date.

## POST /api/agent/rescore

Scores existing client-side leads with the v2 rules. For each lead, the post check reads its post again (the same prompt and fact sheet as the hourly check) and the rulebook gives the tier.

```json
{ "ids": [12, 15], "apply": false, "reopenLost": [] }
```

- Without `ids`: the next 20 open client-side leads (New, MQL, Parked) not yet on v2.
- `apply: false` (the default) only shows the before and after. `apply: true` saves the score and moves the lead (Reject → Lost, Park → Parked, Grow → Accounts to grow, Hot or Warm → out of Parked). Leads already contacted keep their status. `reopenLost` names Lost leads allowed to come back when they now rate Hot, Warm or Grow.
- Its Claude cost is logged like the post check's.

## POST /api/agent/reply-draft

Drafts the public reply (a comment, or a DM when comments are closed) or a LinkedIn DM for leads already in the app. The hourly post check drafts one by itself for every new Hot or Warm client-side lead from a LinkedIn, Reddit, X or Hacker News post: it's saved on the lead (`replyDraft`), shown on the lead's page with a Copy button, and carried in the Slack ping. Use this endpoint to test the wording, to fill in leads that came in earlier, or when a lead's `hasReplyDraft` is false.

```json
{ "leadIds": [36, 31], "save": false, "model": "claude-sonnet-5-5" }
```

- `leadIds`: 1 to 20. Leads on the second side, and leads reached by email (they get an email draft instead), are skipped.
- `save` (default `false`): `false` is a dry run that changes nothing. `true` stores each draft, sets `nextStep` "Post the public reply" when the lead has none, and notes it on the timeline. It never pings Slack.
- `model` (optional): defaults to `REPLY_MODEL`. Its Claude cost is logged as `anthropic` usage, so it counts toward the daily and monthly Claude budgets.
- Or `{ "missing": true }`: draft every open client-side lead that has no message yet (or one of the wrong kind), best first, as many as fit in the time.

Response: `{ "model", "drafted", "saved", "tokens", "drafts": [{ "leadId", "post", "where", "reply", "tip", "saved" } or { "leadId", "skipped" | "error" }] }`.

## POST /api/agent/intake-test

A dry run of the screenshot reading behind "Add lead", "Add person" and the weekly review, to check Claude reads screenshots right. Nothing is saved; the Claude cost (about $0.01) is logged. `multipart/form-data`: `kind` = `lead` | `person` | `analytics`, `images` = one or more JPG/PNG/WebP files (5 MB each at most), `note` = optional text. Answers `{ ok, kind, reading, usage }`.

## GET and POST /api/agent/caps

The credit plan, for an optional credit guard (for example a Claude Code hook on the machine that runs Claude, checked before every paid lead-tool call).

- `GET` → today's plan per tool: target, hard stop (`stopAt`), what's left today, and SnitchFeed's line for the month (see `src/lib/credit-plan.ts`).
- `POST { "tool", "toolName", "reason", "estimate"?, "leftToday"? }` logs a blocked call as an automated run ("Credit guard"), so it shows on the Tools page and the Tool calendar.

## GET /api/agent/report?days=14

Read-only. What every lead tool produced over the last `days` days (1 to 90, default 14), for reviewing and tuning the tools. It changes nothing. Add `&detail=1` for day-by-day numbers and the full rejected list.
- `signals`: counts by `source`, `platform`, `query` and `status`, with the average SnitchFeed fit score.
- `signalLeads`: for each source and query, how many signals became leads, split by score (`hot` 6, `strong` 5, `good` 4, `weak` 3 or less) and by tier.
- `rejectedSamples`: up to 4 recent rejection reasons for each source and query.
- `leadsWindow` and `leadsAllTime`: leads by `source`, `side` and `addedBy`, split by score, and how many have an email, were contacted, replied, were won or lost.
- `leadStatus`: open and closed leads by side and status (archived leads left out).
- `emailFinders`: leads with an email, by `emailSource` and `emailStatus`.
- `possibleDuplicates`: names on more than one lead, with their companies and ids.
- `toolUsage`: every credit row logged in the window.
- `runs`: scheduled runs by day, job, status and trigger (`by`), with summed counts.
- `outbox`: emails by type and status; `contacted`: outreach by side, channel and outcome; `briefs`: each brief's own lead counts and skipped items.

## GET or POST /api/cron/listeners (CRON_SECRET or INGEST_API_KEY)

The hourly run. Timers that call it:
- **GitHub Actions**, every hour (`.github/workflows/hourly-listeners.yml`), with `CRON_SECRET` from the repository secrets `APP_URL` and `CRON_SECRET`. GitHub doesn't guarantee scheduled runs, so a backup helps.
- **Vercel Cron**, once a day (`vercel.json`), with `CRON_SECRET`. Vercel sends the header itself.
- **Optionally, a backup scheduler of your own**, with `INGEST_API_KEY`: `GET /api/cron/listeners?ifIdleMinutes=40`.

`?ifIdleMinutes=N` (1 to 720) skips the run when a run that didn't fail started in the last N minutes, and replies `{ "ok": true, "skipped": "Run #15 started 12 minutes ago, ..." }`.

Each run:
1. marks emails sent from connected Gmails as sent;
2. pulls SnitchFeed mentions from the last `signalMaxAgeHours` (at most 200 a run) into `signals`;
3. curates up to `listeners.maxPerRun` new signals with the Claude API;
4. drafts missing DMs and public replies with the time left, and sends one Slack nudge per DM picked up but not marked Done;
5. records the run in `job_runs`, with `stats.by` set to `github`, `vercel` or `task` (who started it).

It stays under 60 s.

```json
{ "ok": true, "runId": 7, "status": "ok",
  "stats": { "by": "github", "fetched": 12, "inserted": 3, "curated": 3, "leads": 1, "rejected": 2, "duplicates": 0, "errors": 0, "ms": 21450 } }
```

`status` is one of:
- `ok`;
- `partial`: some steps failed;
- `skipped`: nothing could run, for example no SnitchFeed key and no Claude key. `skippedReason` says why.
- `failed`: the reply is HTTP 502.

Other replies:
- `{ "ok": true, "skipped": "..." }` when listeners are turned off in Settings, or when another run is still going.

## GET /api/cron/social (CRON_SECRET or INGEST_API_KEY)

The weekly Instagram pull, called on Sunday evening by `.github/workflows/weekly-social.yml`. It reads each connected account's own posts and numbers from the official Instagram API (`INSTAGRAM_TOKENS`) and saves them on the content calendar. Accounts without a token are skipped. Nothing is posted.

## GET /api/health (public)

Response: `{ "ok": true, "db": true, "time": "2030-01-15T03:00:00.000Z" }`. It holds no secrets and no counts.

## POST /api/webhooks/resend (Resend only)

Resend calls this; you never do. It is signed with `RESEND_WEBHOOK_SECRET`. It answers `503` when the secret isn't set and `401` when the signature is bad.

**What each event does:**
- `email.bounced`:
  - the Outbox row becomes Bounced;
  - the address goes on the never-email list;
  - the Contacted outcome becomes Bounced;
  - the lead becomes Lost (if still early), with a timeline note.
- `email.complained`:
  - the address goes on the never-email list as Complaint;
  - the Outbox row becomes Opted out;
  - the Contacted outcome becomes Not interested.
- `email.opened` (once open tracking is on for your sending domain): the email's open count and times, and a note on the lead's timeline the first time each email is opened.
- Any other event gets a `200` and is ignored.

## POST /api/webhooks/ayewatch (AyeWatch only)

AyeWatch calls this; you never do. It sends one `topic.update` event each time a monitor (one of your X searches) finds new posts.

**How it's checked:**
- `X-AyeWatch-Signature: sha256=<hex>`: an HMAC-SHA256 of the raw body, keyed with AyeWatch's webhook secret.
- The app reads that secret from AyeWatch with `AYEWATCH_API_KEY` and keeps it in memory for 30 minutes (once more on a mismatch, in case it was rotated). `AYEWATCH_WEBHOOK_SECRET`, if set, is used instead.
- It answers `503` when there's no key or the secret can't be read, and `401` when the signature is bad.

**What it stores:**
- One signal per post link in `evidence` (`source` "ayewatch", status `new`):
  - `externalId` is the post link: X links become `https://x.com/<user>/status/<id>`, so twitter.com and x.com copies match;
  - `text` is the post's quote, `author` the X handle, `query` the monitor's name;
  - `title` is the update's headline only when it has one post.
- An update with no links becomes one signal with `externalId` `update:<update_id>`.
- A repeat (AyeWatch retries up to 10 times) is skipped. Each call adds a `job_runs` row (`job` "ingest", `stats.by` "ayewatch").
- It doesn't curate: the hourly listener run does, like SnitchFeed's posts. It answers well inside AyeWatch's 10-second limit.

## GET or POST /api/agent/ayewatch

Claude manages AyeWatch through the app, so the AyeWatch key stays in the app's environment. Auth: Bearer `INGEST_API_KEY`. Secrets are never returned.

- `GET` → `{ connected, hookUrl, webhook, topics }`: where AyeWatch sends posts, and every monitor (id, name, interval, on or paused).
- `POST {"action": "set-webhook"}`: points AyeWatch at this app's `/api/webhooks/ayewatch` (or `url`, another https address of this app ending in that path). AyeWatch emails the account owner when the address changes.
- `POST {"action": "create", "topic": {...}}`: creates a monitor; `topic` is AyeWatch's `POST /topics` body.
- `POST {"action": "pause" | "resume", "id": 123}`: stops or restarts a monitor.
- `POST {"action": "update", "id": 123, "topic": {...}}`: changes a monitor; `topic` is AyeWatch's `PUT /topics/:id` body (`name`, `interval`, `is_active`, or `source` to replace the search and its filter). Unknown fields get a 400. Pass `name` with `source`, or AyeWatch renames the monitor.
- Creating, resuming or changing a monitor's search spends AyeWatch credits, so only with a person's go-ahead.
