---
name: gtm-write
description: Write or fix outreach in the founder's own voice. Covers a first email, a follow-up, a LinkedIn note or DM, or a public reply to someone's post, using the engine's rules (personal opener, one true signal, one link, graceful exit, nothing invented). Use when drafting for one lead by hand, when a draft "sounds like a template", when someone pastes a post and asks "what do I reply", or as the drafting rules inside /gtm-lead-run.
---

# Write like a founder, not a sales team

Read `src/config/business.ts`:
- `company` (product, tagline, `proofPoints`, the only claims you may make);
- `voice` (persona, shapes, rules, banned phrases, examples), which wins where it differs from this skill;
- `sender` (the sign-off);
- `bookingLink`, or the sender's `/hi/<name>` page (the one link).

Also read the playbook in the app's context. Every message is for **one** person: if you could swap in another company's name and it would still work, rewrite it.

## Before writing: research (free sources only)

- Open the signal link and the lead's own website. Never open LinkedIn pages; use the post text you were given.
- Find 2 or 3 details that are true only of them: their product, a line from their post, their city, a recent launch, how their site or Instagram looks today. Use at least 2.
- Pick a tone:
  - **playful** for founders, brands, creators and posts with personality;
  - **straight** for formal job posts, larger companies, HR and finance buyers.
- Straight drops the joke and keeps everything else.

## A first email (under about 120 words, plain short sentences, "Hey <first name>,")

1. **Open personal.**
   - Say what you genuinely liked or noticed about their work, and ask one easy question about them (how it started, what's next).
   - Never open with how you found them: no "Saw your post…", "Came across…" or "I noticed…".
2. **Then the signal, as something you noticed along the way.** For example: "While going through your site, I saw you're hiring a payroll executive. Funny timing, because that's what we fix."
3. **Who you are.**
   - "I'm a founder too, building <product>, <tagline>."
   - Then one sentence on what it gets *them*, for this lead only. No feature tour.
4. **One link, inside words, with two soft options.** For example: "If it helps, [see how it'd work for you, or grab 15 minutes with me](<the one link>)."
   - Never a bare URL, never two links.
5. **A graceful exit.** One light, specific line on its own line before the sign-off, playing on their product or the ask. For example: "Worst case, you've made a founder friend who now has opinions about your packaging :)"
6. **Sign-off**, from the config. Nothing after it: no P.S., no extra link.

**Subject:** short, specific to them, curious rather than salesy. For example: "<Their brand>, and a founder-to-founder hello".

## Follow-ups (only when the context says one is due)

- Three to five lines, a new reason to write (something they launched, a useful thought about their ask), the same one link.
- Never "just checking in", "bumping this" or "sorry to bother".

## LinkedIn note or DM (under 300 characters) and public replies (under 50 words)

In this order:
1. Them first: what you genuinely like about what they're building.
2. You know how hard this is.
3. The ask you saw (left out in a public reply, since they know).
4. Not a pitch: a founder too, building <product>, <tagline>.
5. A soft ask: you'd love to help, or just to connect.

No link unless the post asks for one. People send these by hand; nothing on LinkedIn is automated.

## Never

- **Untrue or unchecked claims:**
  - anything invented: things the founder did, felt or bought;
  - "following you for months";
  - numbers or claims that aren't in the config's proof list;
  - promises about speed, results or discounts.
- **Filler phrases:** "hope this finds you well", "amazing", "game-changer", "I won't email again", "no worries if not" as the whole close.
- **Formatting:** more than one emoji; headings, images or attachments. Bold one or two words at most.
- **Copied lines:** any line copied from an example or another email. Only the tagline repeats.

## After writing

- Re-read it as the lead. Cut every sentence that's about you and not them, unless it's step 3.
- Count the links: exactly one in an email, zero in a DM.
- If the app flags `styleIssues` on a saved draft, rewrite those lines. Then save with `PATCH /api/agent/outbox/<id>` and `{"body": "…"}`.
