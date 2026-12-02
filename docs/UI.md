# GTM Engine UI rules

The goal: simple to understand, simple to act on. Every screen should be clear at a glance, with one obvious main action and as few fields as possible.

## Layout
- Full width, left-aligned (the app layout has no max width and no centring). Reading pages (the brief) may set `max-w-[900px]` on their own column, still left-aligned.
- Aim for one screen without scrolling on a 1440×900 laptop. Long lists get "Show more" (`ShowMore`) or paging, not endless cards.
- Page = `PageHeader` (title, one plain line, actions on the right) → optional `Segmented` switcher → content. No eyebrows, no stat-card walls: at most one row of 3-4 `Stat`s.

## Speed
- Every click must change the screen at once. `src/app/(app)/loading.tsx` shows a skeleton the moment the section changes and lets Next prefetch every sidebar page; sidebar items light up on click (`useLinkStatus`); pages seen in the last 30 s reopen instantly (`staleTimes.dynamic` in `next.config.ts`).
- Never add `loading.tsx` inside a section folder whose page keeps filters or tabs in its URL (leads/, reach-out/, content/...): it would flash the skeleton on every filter change. Pages one level down without URL filters (leads/[id], brief/[date]) have their own.
- Never key a `FilterBar` on the search text: the box gets rebuilt mid-typing and loses the cursor. `FilterBar` keeps search boxes in step with the URL itself and shows a small spinner while the list reloads.

## Components (all in `@/components/ui`)
- Buttons: `Button` / `ButtonLink` / `SubmitButton` only. `primary` (the accent colour) for the one main action on a screen, `outline` for every other action, `ghost` for quiet ones, `danger` for delete/archive. Sizes `md` (40px) and `sm` (32px on desktop, 36px on phones). Never hand-roll a `<button className=...>` with its own colours or `rounded-full`.
- Switchers / tabs: `Segmented` (grey track, white chosen option), links with their own URL.
- Filters: `FilterBar` (one row, applies itself, no Filter button) with label-less `Input type="search"` and `Select`s whose placeholder says what they filter ("All statuses"). Put the extra dropdowns in its `more` prop: on phones they fold behind one "Filters · n" button.
- Dropdowns: `Select` (our own arrow, 12px inside the border). For 2-5 short options use `ChoiceChips` instead.
- Pop-ups: `ModalButton` / `Modal` for small forms (3 fields or fewer).
- Cards: `Card` (thin border, 14px corners). `sticker` only for the single most important thing.
- Inputs: `Input`, `Textarea`, `Field` (label above, sentence case).
- Tables: `Table/TH/TR/TD` inside a `Card className="overflow-hidden"`.
- Status: `StatusPill`, `ScorePill`, `Badge`. In lists use `StatusDot` (a dot and the word) so a row has at most one pill (the tier) and one count.
- Saves that have no Save button (a dropdown that saves itself, a rename) say so with `toast("Status saved")`: short words, successes fade after 2.6 s, errors stay until closed.
- Lists you move through: wrap them in `ListKeys` and mark each row `data-row` (J / K, Enter, Esc).
- Row tools that aren't the main thing (the rename pencil) show on row hover on desktop (`pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100`) and stay visible on touch screens.

## Navigation
- ⌘K / Ctrl+K opens the command menu (`components/shell/command-menu.tsx`): every page plus lead search by name, company, email or city. "/" jumps to the page's search box; G then T / L / R / I / C / B jumps to Today, Leads, Reach out, Inbound, Content calendar, Brief calendar.
- Phones get a bottom tab bar (Today, Leads, Reach out, Inbound, More); "More" opens the full menu. Never more than 5 tabs.

## Phones
- Inputs are 16px on phones (anything smaller makes iPhones zoom in), 14px from `sm` up.
- Keep the safe areas: the tab bar pads `env(safe-area-inset-bottom)`, and the app sets `viewportFit: "cover"`.
- Board views are desktop only; phones get the list.

## Colour
- The palette lives in `src/app/globals.css` as CSS variables (page, card, ink, muted, line, one accent, and the status colours). Change the accent there, not in components.
- Text and links in the accent colour use `text-brand-text`, a darker shade that keeps at least 4.5:1 contrast on every background. Fills and buttons use `brand-ui`. If you change the accent, check both.
- Motion: hovers 150 ms, panels and toasts 200 ms ease-out, no bounce, only `transform` / `opacity` / colours. `prefers-reduced-motion` turns it all off.

## Words
- Plain English, sentence case, short. Say "the GTM engine", not "the app".
- Business words (company name, side labels such as "Customer" and "Partner", the sender's name) come from `src/config/business.ts`. Never hard-code them in a component.
- The second side of leads (stored as "freelancer", shown as `business.sides.freelancer.label`) is optional; keep its screens and copy light.

## Sending email (from each person's own Gmail)
- Reach out → Email's main button is **Open in Gmail** (setting `outreach.sendVia`, "gmail" by default; "resend" brings back Send and Send all through Resend). One click saves the edits, checks every sending rule and the claim lock, makes the clicker the lead's owner, copies the email as Gmail-style HTML (`emailHtml` in `src/lib/email-style.ts`) and opens a Gmail compose window from their sending account with To and Subject filled in. They paste, press Send in Gmail, then **I sent it** records it (`markSentFromGmail` → `recordSent` in `src/lib/outreach.ts`).
- The copy must start inside the click (Safari): `navigator.clipboard.write` gets a `ClipboardItem` of promises that the server action fills in. If copying fails, the body goes into the Gmail URL as plain text; if the new tab is blocked, a real "Open Gmail" link shows.
- Drafts opened but not marked sent carry an "Opened in Gmail" badge (`outbox.gmail_opened_at`). A scheduled check can mark them with `POST /api/agent/outbox/<id>/sent` when it sees a reply.
- **Connect Gmail** (`src/lib/gmail.ts`, `/api/google/connect` → `/api/google/callback`, Google keys `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`): each sender connects the Gmail on their work domain once (scopes gmail.compose + gmail.metadata). Then Open in Gmail writes the formatted draft into their Gmail (`writeGmailDraft`, updates the earlier one) and opens it (`#drafts?compose=<message id>`): no copy and paste. The new tab is opened inside the click and pointed at the draft once the server answers. `syncGmailSends` (`src/lib/gmail-sync.ts`) checks each opened draft's thread for a sent message, in the hourly listener run and after Reach out opens (every 2 min at most), and records it as sent at Gmail's time. The refresh token is sealed with AES-256-GCM in `secrets` ("gmail:<sending address>"); Skip and Delete remove the Gmail draft too.
- One link per email, to the sender's page `/hi/<first name>` (`src/lib/pages.ts`, public, no tracking): the main call to action (`business.company.signupUrl`, labels from `business.senderPage`) and "Book 15 minutes with <name>" (their booking link from the Team page; the default sender uses `business.bookingLink`; with no link the button says "Reply to my email"). Drafts link the default sender's page; `personalizeBody` swaps in the sender's.
