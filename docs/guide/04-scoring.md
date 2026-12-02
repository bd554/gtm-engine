# 4. Scoring: one judge, one rulebook

Early on we let the AI give each lead a score. Two runs would score the same post differently, and nobody trusted the numbers. So we split the job:

- **Claude reads and reports.** For every post, job or page it fills a **fact sheet**, copying quotes word for word.
- **Code decides.** One rulebook (`src/lib/score.ts`) turns the facts into a tier. Same facts, same tier, whoever found the lead: the morning run, the hourly check, or a teammate adding a screenshot.

## The fact sheet

| Field | What goes in |
|---|---|
| `service` | The work asked for, matched to your list of what you deliver |
| `buyer` | What kind of company or person (startup, small business, agency, large company, individual...) |
| `posterRole` | Who posted: founder, marketing, HR, recruiter... |
| `dealShape` | The shape of the deal: a project, a subscription, a retainer, a hiring signal... |
| `askType` | A direct ask, a request for recommendations, a job post, a trigger (funding, launch) or nothing |
| `budget` | The lowest stated budget, in your currency, with the words that state it |
| Quotes | Scope, deadline, repeat need, proof they can pay, a second signal: each copied exactly from the text, or left empty |
| `redFlags` | Selling their own services, a recruiter, unpaid, equity only... |
| `inMarket` | Is it in your market: yes, likely, unclear or no |

**Quotes are checked.** The app looks for every quote inside the text Claude read. A quote it can't find counts as not said, so Claude can't talk a lead up.

## The grid

Two grades:
- **Fit, A to D:** how well the business matches your buyer. The service you deliver (core counts more than adjacent), the kind of buyer, budget or proof they can pay, project-shaped work, a repeat need.
- **Intent, 1 to 4:** how strong and fresh the need is. A direct ask, a listed scope, a deadline, a stated budget, freshness (under 24 hours is best; over 7 days loses points), a second independent signal. A post with 25+ replies already loses points.

| | Intent 1 | Intent 2 | Intent 3 | Intent 4 |
|---|---|---|---|---|
| **Fit A** | Hot | Hot | Grow | Grow |
| **Fit B** | Hot | Warm | Grow | Park |
| **Fit C** | Warm | Park | Park | Park |
| **Fit D** | Park | Park | Park | Park |

| Tier | What happens |
|---|---|
| **Hot** | Reach out today with the best draft and a named person. A live public ask gets its public reply first |
| **Warm** | Normal outreach |
| **Grow** | A strong company with no live need. No pitch yet: a slow, relationship-first touch over a few weeks |
| **Park** | Saved and visible. No email, no DM, no lookup |
| **Reject** | Outside your market, outside what you deliver, a red flag, or too old. Not saved as a lead, but listed under Leads → Rejected with the reason, so you can rescue it |

## Your three dials

All three live in `src/config/business.ts` (`services` and `outsideWork`, `minDealSize`, `scoring.maxAgeDays`), and `/gtm-icp` sets them with you.

1. **What you deliver:**
   - **core:** most of your work;
   - **adjacent:** you can do it;
   - **outside:** always rejected.
   What counts is the work asked for, not the company: a fashion brand that needs a website is a web lead.
2. **The deal floor.** A lead whose stated budget is under it is parked, never emailed.
3. **Freshness windows.** How old an ask, a job post or a trigger can be before it's rejected.

## Check before you change

`POST /api/agent/score` scores sample posts without saving anything. When you change a dial, run five posts you know should be Hot and five that shouldn't, and compare before and after.
