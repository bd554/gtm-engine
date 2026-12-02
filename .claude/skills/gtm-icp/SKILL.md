---
name: gtm-icp
description: Fit the GTM engine to a business. Interview the founder about who buys, what a buying signal looks like, what they deliver and how they talk, then write the business config, the scoring inputs, the outreach playbook and the search terms for every lead tool. Use on first setup, when the business or offer changes, when leads look wrong, or when someone says "change who we target", "ICP", "make it work for <industry>".
---

# Fit the engine to a business

The engine is only as good as its picture of the buyer. This skill turns a 15-minute conversation into three things:
- the business config (`src/config/business.ts`);
- the playbook rows the drafts use;
- a search list for every lead tool.

## 1. Interview (ask in small groups, never all at once)

Read `src/config/business.ts` first, so you know every field you need to fill. Then ask, two or three questions at a time, with an example answer for each so they can just correct it:

1. **What you sell, in one line,** and the tagline you'd want in every email. Your website.
2. **Who buys.**
   - The company type and size, the market or country, and the person who decides (founder, HR head, marketing lead...).
   - Who is *not* a buyer (too big, wrong country, competitors, agencies selling the same thing).
3. **Buying signals.** What does a company do or say right before it needs you? List the strongest first. For example:
   - a public post asking for exactly this;
   - a job post for the role you replace;
   - fresh funding;
   - hiring fast;
   - a new law or deadline;
   - a launch;
   - a bad review of a competitor;
   - a company using a tool you replace.
4. **What you deliver:**
   - **core:** you're great at it;
   - **adjacent:** you can do it;
   - **outside:** always reject.
5. **The deal floor:** the smallest deal worth chasing.
6. **Proof:** numbers and claims you're allowed to use, exactly as they may appear (for example "800+ members"). Nothing else will ever be claimed.
7. **Voice:** how you'd write to a founder you admire.
   - Playful or straight, and who gets which.
   - Words you never want used.
   - Ask for one email they've sent that they liked.
8. **The one link** every email carries: a booking page, a signup, or the app's own `/hi/<name>` page (it offers both "start" and "book a call").
9. **Who sends.** Teammates, and their sign-offs.

## 2. Write it

- **`src/config/business.ts`:** fill every field from the answers. The main ones:
  - `company`, including `proofPoints`;
  - `market`, with currency, locale and time zone;
  - `icp` and `buyingSignals`;
  - `alwaysReject`;
  - `services` and `outsideWork`;
  - `minDealSize`;
  - `scoring`: buyer types, deal shapes, red flags, budget tiers, freshness windows;
  - `sides`;
  - `sender` and `bookingLink`;
  - `senderPage`;
  - `voice`.
  - Keep the field names and types exactly as they are; change only the values.
  - Remove the example business completely.
  - Run `npx tsc --noEmit` afterwards.
- **The playbook** (the app's Settings → Playbook, or the seed in `src/db/seed-data.ts` before the first deploy):
  - one "Rules for every draft" row;
  - one row per lead type, saying what that buyer's pain is in their words and the one line answer.
  - Keep each row short; drafts use them as one phrase, not a paragraph.
- **The scoring inputs.**
  - The rulebook in `src/lib/score.ts` reads its business values from the config: services radius, buyer types, deal floor.
  - Don't change the rule engine itself unless the founder asks. Check a few sample posts with `POST /api/agent/score` (free, saves nothing) once the app is online.
- **`docs/guide/my-searches.md`:** a search list per tool, with why each one fits:
  - **SnitchFeed:** 5 to 9 LinkedIn and X searches, as phrases people really post ("looking for a payroll software", "any recommendations for HRMS"). Keep it at or under the plan's search count.
  - **F5Bot:** 5 to 10 keywords for Reddit and Hacker News.
  - **TheirStack:** job titles, job description words and filters (country, company size, posted in the last N days), plus technographics if a tool you replace is detectable.
  - **Crustdata:** job titles for its job search; company filters (headcount band, growth, funding stage); which people to look up (titles).
  - **Google Alerts:** 1 to 3 phrases (your brand mentions, one strong trigger).
  - **Email finder order:** cheapest first.

## 3. Check it with the founder

Show them three made-up posts that should be **Hot** and two that should be **Rejected** under the new config. Ask if that matches their gut, and adjust until it does. Then commit with their yes:

```bash
git add -A && git commit -m "Fit the engine to <business>"
```

## Examples of how far the engine can move

- **Marketplace for freelancers** (where this engine started): signals are public "need a freelancer" posts and freelance-type job posts; the buyer is a founder of a small startup or D2C brand.
- **HR / payroll software:**
  - Signals: companies crossing 50 or 100 people, a first HR manager job post, fresh funding, posts asking for HRMS recommendations, new labour rules, reviews complaining about a current tool.
  - Buyer: the founder, COO or HR head at 20 to 500 people.
  - Sources: job and headcount data first; listening second.
- **Agency:**
  - Signals: job posts for the role they'd outsource, launches, funding, a weak website or ads.
  - Buyer: the marketing head.
