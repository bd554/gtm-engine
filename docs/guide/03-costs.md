# 3. Costs

Prices are monthly, from each tool's own pricing page on 30 Nov 2026, converted at about ₹92 to the dollar. Indian prices for Claude and Google Workspace include their local pricing. Prices change, so check each link before you buy. "Unverified" means the pricing page didn't show the number and we used the tool's docs or our own account.

## Three budgets

| | Start free | Lean (recommended) | Our setup |
|---|---|---|---|
| Vercel, Neon, Resend, GitHub Actions | ₹0 | ₹0 | ₹0 |
| Claude subscription | Pro, about ₹2,000 | Max, from about ₹12,000 | Max |
| Claude API, for the app's own checks | skip | about ₹550 | about ₹550 |
| Google Workspace | skip (send with Resend) | ₹270 a user | ₹270 a user |
| SnitchFeed | – | about ₹4,350 | about ₹4,350 |
| Crustdata | – | – | about ₹5,000 of credits |
| F5Bot, Google Alerts, TheirStack free, email finders' free plans | ₹0 | ₹0 | ₹0 |
| **About a month** | **₹2,000** | **₹17,000** | **₹22,000** |

- **Start free** is enough to learn what your buyers' signals look like:
  - F5Bot alerts;
  - TheirStack's free job posts;
  - free email finders;
  - Claude Pro running the lead run a few times a week by hand.
- **Lean** adds the hourly check (it needs the Claude API) and one paid listener. On Pro, the full daily schedule (an hourly check from 7 am to 11 pm plus two morning runs) will run out of usage within a day or two of the week; that's why Lean says Max.
- **Our setup** is what we ran in November 2026.

## Tool by tool

| Tool | Free | Cheapest paid | Notes |
|---|---|---|---|
| [Claude](https://claude.com/pricing) | Free plan (no Claude Code) | Pro $20 (about ₹2,000 in India), Max from $100 (from about ₹12,000 in India) | Claude Code is included from Pro. Indian prices unverified on the page |
| [Claude API](https://platform.claude.com/docs/en/about-claude/pricing) | Some starter credit | Pay per use | The app's hourly checks run on the cheapest Haiku model. Ours: 35 checks for $0.20 a day. Capped at $1 a day in Settings |
| [Vercel](https://vercel.com/pricing) | Hobby: plenty for this app; scheduled jobs only once a day | Pro $20 | The hourly timer runs on GitHub Actions, so Hobby is enough technically. Hobby is meant for personal, non-commercial projects: check [Vercel's terms](https://vercel.com/legal/terms) for business use |
| [Neon](https://neon.com/pricing) | 1 GB per project, scales to zero | Pay-as-you-go, about $15 for a small database | Free is plenty for years of leads |
| [Resend](https://resend.com/pricing) | 3,000 emails a month, 100 a day | Pro $20 | Sign-in codes, plus lead emails if you don't use Gmail |
| [GitHub Actions](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions) | About 2,000 minutes a month on a private repo | – | The hourly timer uses well under that |
| [Google Workspace](https://workspace.google.com/intl/en_in/pricing) | – | Business Starter ₹270 a user (annual) | Needed to send lead emails from your own domain's Gmail |
| [Slack](https://slack.com/pricing) | Free plan | – | New Hot leads ping a channel. Optional |
| [SnitchFeed](https://snitchfeed.com/pricing) | Short trial | Starter $47: 7,000 credits, 10 tracked terms | LinkedIn searches cost more credits than X. Every search edit costs a one-time catch-up, so change searches at most once a week |
| [AyeWatch](https://ayewatch.ai/pricing) | A few preview runs | From $9 | Unverified. X only |
| [F5Bot](https://f5bot.com) | Free | – | Reddit and Hacker News keyword alerts by email |
| [Google Alerts](https://www.google.com/alerts) | Free | – | Keep it to 1 to 3 alerts; most news alerts are noise |
| [TheirStack](https://theirstack.com/en/pricing) | 200 credits a month (unverified) | – | Job posts by title, country, company size and technology |
| [Crustdata](https://crustdata.com/pricing) | Some starter credits | Pay-as-you-go credit packs | Unverified. Powerful and easy to overspend: always set a limit, and look up people for one company at a time |
| [Apollo](https://www.apollo.io/pricing) | About 75 credits (unverified) | Basic $49 a seat | Best first finder for founders |
| [Hunter](https://hunter.io/pricing) | 50 credits | Starter $34 a month yearly | Also verifies emails |
| [Prospeo](https://prospeo.io/pricing) | About 75 to 100 credits (unverified) | Starter about $39 | |
| [Lusha](https://www.lusha.com/pricing/) | 40 credits | Starter about $37 a month yearly | |
| [Enrow](https://enrow.io/pricing) | 50 credits | $17 for 1,000 | A cheap extra finder |

## Keeping the bill flat

- **Set a daily cap for every paid tool** in Settings → Tool limits. The app works out each day's target as the smaller of your cap and what's left this month ÷ days left. The credit guard blocks any call past target + 5%.
- **Count before you pull.** Most data tools have a free count; the runs use it before every paid search.
- **Free plans stack.** Five finders' free plans together give a few hundred lookups a month, enough for 10 to 15 good leads a day.
- **The weekly review kills waste.** A search that brings posts but no replies gets cut on Sunday.
