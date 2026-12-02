# 1. How it works

## The loop in one line

**Find a signal → Claude reads it and fills the facts → the rulebook gives a tier → find a work email → personal draft → you click Send → follow up → won.**

A *signal* is anything that says a company may need you right now:
- a public post asking for what you sell;
- a job post for the role you replace;
- fresh funding;
- a launch;
- a new rule they must follow.

The engine's whole job is to notice signals fast, keep only the real ones, and get a good first message in front of you while the signal is still warm.

## The 11 tools

| Tool | What it finds | How often | Cost |
|---|---|---|---|
| **SnitchFeed** | LinkedIn and X posts asking for what you sell (your own search phrases) | Pulled by the app every hour | Paid, from $47/month |
| **AyeWatch** | X posts asking for what you sell | Arrives by webhook as it happens | From $9/month |
| **F5Bot** | Reddit and Hacker News posts with your keywords | Alert emails, read every hour | Free |
| **Google Alerts** | Your brand mentions, plus one strong trigger | Alert emails, read every morning | Free |
| **TheirStack** | Job posts from LinkedIn, Naukri and company career pages, filtered by title, country and company size | Morning run | Free plan, 200 credits a month |
| **Crustdata** | Job posts, company data (headcount, growth, funding) and the person to write to | Morning run | Pay-as-you-go credits |
| **Apollo, Hunter, Prospeo, Lusha** | Work emails for leads you already have | Hot leads within the hour, the rest in the morning | Free plans, capped per day |
| **Claude** | Reads every post, fills the fact sheet, researches the lead, writes the draft | All day | Your subscription, plus about $0.20 a day of API for the app's own checks |

Any tool is optional. A run skips a tool that isn't connected and says so. You can start with only the free ones (F5Bot, Google Alerts, TheirStack's free plan and the free email finders), then add paid ones once you know which signals your buyers give off.

## Who does what

| Claude (scheduled) | You (about 20 to 30 minutes a day) |
|---|---|
| Pulls and reads new posts every hour | Opens **Today** |
| Scores every candidate with the rulebook | Reads each draft in **Reach out**, fixes anything that sounds off, clicks **Send** |
| Finds work emails within each tool's daily cap | Posts the public replies and sends the LinkedIn notes by hand |
| Drafts first emails, follow-ups, DMs and public replies | Moves a lead along when it replies, books a call, or is won |
| Writes the morning brief | Takes the calls |

## A day in the engine (India time; change it in `src/lib/dates.ts`)

| When | What runs | What it does | Where you see it |
|---|---|---|---|
| 7:30 am, every day | Founder brief (`/gtm-founder-brief`) | Action items from your inbox, today's calls, 5 people to connect with, the news, one idea and one video | Today, Networking |
| 8:30 am, Monday to Saturday | Lead run (`/gtm-lead-run`) | Replies handled, job posts and funding searched, everything scored, emails found, drafts written | Leads, Reach out |
| Every hour, 7 am to 11 pm | Hourly check (`/gtm-hourly` plus the GitHub Action) | New posts pulled and scored, a public reply drafted, Slack ping for Hot leads, their email found within the hour | Leads, Slack |
| Sunday, 11 pm | Weekly review (`/gtm-weekly-review`) | Which source turns into calls, which wastes credits, up to 5 specific changes for you to approve | `reviews/` |

The Claude runs are scheduled tasks in the Claude desktop app. They run on your computer, so it has to be on and awake. If a run is missed, the Tool calendar shows a red dot on that day.

## The screens

| Screen | What it's for |
|---|---|
| **Today** | New leads, emails to send, follow-ups due, the brief. Start here every morning |
| **Leads** | Every lead as a list or a board, with Claude's note, the facts, the timeline and the status. **Rejected** shows every post the engine dropped and why, so you can rescue one |
| **Reach out** | Email drafts (open in Gmail or send), DMs and public replies to post, and what was sent |
| **Networking** | The 5 people a day from the founder brief, with a note ready to send |
| **Tool calendar** | Each day, per tool: leads found, runs, credits, and how many turned into replies |
| **Channels** | Every lead source and email finder, with its plan and status |
| **Settings** | Daily caps per tool, the email limit, the playbook (your voice and your buyers' pains), the team and their roles |

## Lead statuses

**New → MQL (qualified, worth reaching out) → Contacted → Replied → Call booked → Demo done → Won.**

Two more sit outside the line:
- **Parked:** not now. It stays visible and is checked again later.
- **Lost:** not happening. Add a short reason, so the weekly review can learn from it.

## Why it works

- **Speed.** A public ask answered within the hour beats a perfect email a week later. The hourly check exists for that.
- **One judge.** Scoring is code, not vibes, so the team trusts the tiers and stops arguing about each lead.
- **Personal by default.** Every draft is about the reader first. It's slower to write, which is why Claude writes it.
- **A budget you can't blow.** Every paid tool has a daily cap and a hard stop.
- **It learns.** When you re-rate or rescue a lead by hand, the next run turns that into a lesson.
