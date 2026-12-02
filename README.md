# GTM Engine

**A lead machine you own: it finds people who need what you sell, checks them, writes to them like a founder would, and tracks every lead until it's won.** Claude does the searching, reading and drafting. You do the parts that need a human: reading the drafts, clicking Send, and taking the calls.

We built this for our own startup, and it became the backbone of how we find clients. In one week it checked **312 posts** and found **66 leads**. Its own AI checks cost **about $0.20 a day**. This repo is the whole thing, cleaned up so you can fit it to your business.

> Built by Akshar Tripathi ([@aktrip05](https://www.instagram.com/aktrip05/)), co-founder of [Independ](https://beindepend.com/?ref=axbaej), a platform making independent work dependable.

---

## What it does

```mermaid
flowchart LR
    A["Public asks<br/>LinkedIn, X, Reddit"] --> C
    B["Job posts, funding,<br/>company data"] --> C
    C["Claude reads each one<br/>and fills a fact sheet"] --> D{"One rulebook<br/>gives the tier"}
    D -->|Hot / Warm| E["Find a work email<br/>within today's credits"]
    D -->|Grow| G["Account to grow,<br/>no pitch yet"]
    D -->|Park / Reject| H["Kept visible,<br/>never emailed"]
    E --> F["Personal draft<br/>in Reach out"]
    F --> I["You read it<br/>and click Send"]
    I --> J["Follow-ups, replies,<br/>calls, won"]
```

- **It listens all day.**
  - **Every hour:** new public posts from people asking for what you sell (SnitchFeed for LinkedIn and X, F5Bot for Reddit, AyeWatch for X).
  - **Every morning:** job posts, funding news and company data (TheirStack, Crustdata, free news).
- **It judges with one rulebook.**
  - Claude reads each post and fills a fact sheet, copying quotes word for word.
  - Plain code turns the facts into a tier: **Hot, Warm, Grow, Park or Reject**.
  - The same post always gets the same tier, and a quote Claude invented counts as not said.
- **It finds a real work email,** cheapest tool first: the company's own site, then Apollo, Hunter, Prospeo or Lusha. Each tool has a daily cap, so free plans last the month. It never guesses an address.
- **It writes like a founder.**
  - Each draft opens with something true about them and mentions the signal second.
  - It carries one link and exits gracefully.
  - It's under 120 words, with no "Saw your post…".
- **Nothing goes out on its own.** You review in **Reach out** and click Send. Emails go from your own Gmail, so they look typed and land in Primary.
- **It tracks everything:**
  - leads from New to Won;
  - the never-email list;
  - credits per tool per day;
  - which source actually turns into calls.

## What's in this repo

| | |
|---|---|
| **The web app** (`src/`) | Next.js + Postgres. Shows Today, Leads, Reach out, Networking, the Tool calendar, Team and roles, and Settings. Free to host on Vercel and Neon. |
| **7 Claude skills** (`.claude/skills/`) | `/gtm-setup`, `/gtm-icp`, `/gtm-lead-run`, `/gtm-hourly`, `/gtm-founder-brief`, `/gtm-write`, `/gtm-weekly-review` |
| **The credit guard** (`tools/credit-guard.mjs`) | A Claude Code hook that blocks any paid lookup past the day's budget. It's already switched on in `.claude/settings.json`. |
| **The manual** (`docs/guide/`) | How it works, setup, costs, scoring, outreach, and what we learned the hard way |

## Start in 3 steps

1. **Unzip the kit** somewhere you'll keep it, for example your Documents folder.
2. **Open the folder in Claude Code** (the Claude desktop app's Code tab, or `claude` in a terminal).
3. **Type `/gtm-setup`.** Claude runs it on your computer first (10 minutes, no accounts, fake demo data to click around), then fits it to your business with `/gtm-icp`, then walks you through putting it online.

Prefer to read first? Start with [How it works](docs/guide/01-how-it-works.md).

## What it costs

| | Start free | Lean (recommended) | Our setup |
|---|---|---|---|
| Hosting, database, email, hourly timer | ₹0 | ₹0 | ₹0 |
| Claude subscription (runs the daily skills) | Pro, about ₹2,000 | Max, from about ₹12,000 | Max |
| The app's own AI checks (Claude API) | skip | about ₹550 | about ₹550 |
| Google Workspace (send from your domain's Gmail) | skip, use Resend | ₹270 a user | ₹270 a user |
| Lead data (SnitchFeed, Crustdata) | free alerts only | one of them, about ₹4,500 | both, about ₹9,500 |
| Email finders | free plans | free plans | free plans |
| **About a month** | **₹2,000** | **₹17,000** | **₹22,000** |

Prices are monthly, from each tool's pricing page on 30 Nov 2026, at about ₹92 to the dollar. The full breakdown, and what each tool's free plan gives you, is in [Costs](docs/guide/03-costs.md).

## The guide

1. [How it works](docs/guide/01-how-it-works.md): the loop, the tools, the screens, a day in the engine
2. [Setup](docs/guide/02-setup.md): every step, what you do and what Claude does
3. [Costs](docs/guide/03-costs.md): three budgets, tool by tool
4. [Scoring](docs/guide/04-scoring.md): the fact sheet, the tiers, why one rulebook
5. [Outreach](docs/guide/05-outreach.md): the email shape, DMs, sending from Gmail
6. [Lessons](docs/guide/06-lessons.md): what we got wrong so you don't have to
7. [Your searches](docs/guide/my-searches.md): the search list `/gtm-icp` writes for you

## Rules it lives by

- **A human sends everything.** Runs only draft.
- **No LinkedIn automation:** no scraping and no automated messages. Our accounts got throttled when we tried; people send notes by hand.
- **No guessed emails and no phone numbers.**
- **Every paid tool has a daily cap and a hard stop.**
- **Every line in a draft must be true.**

## License

MIT. Use it, change it, sell with it. If it brings you a client, tell us on Instagram: [@aktrip05](https://www.instagram.com/aktrip05/).
# Build fix - 2026-12-02 15:14:15
