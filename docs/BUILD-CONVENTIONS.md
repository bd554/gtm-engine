# GTM Engine: build conventions

Read this before adding or changing code. GTM Engine is an open-source go-to-market app for a small team:
- the daily brief;
- leads (two sides, each with its own funnel), signals from listeners, Reach out and the funnel;
- the content calendar and metrics;
- tool credits, the team and its roles, and an API for scheduled Claude runs.

The UI copy is plain, friendly English with no jargon. Its users are a founder or two and a few teammates, often non-technical.

## Fit it to your business first

Everything business-specific lives in **`src/config/business.ts`**: the company name, pitch and tagline, website and sign-up link, market (country, currency, locale, time zone), who the buyer is, what counts as a buying signal, the services radius, the minimum deal size, the scoring rulebook's values (buyer types, ask types, deal shapes, red flags, budget tiers), the side labels, the default sender and sign-off, the booking link, the `/hi/<name>` page copy and the voice of every draft.

- Never hard-code the company name, a person, a link or a market in code or prompts. Import `business` from `@/config/business` (it is plain data, safe in client components too).
- Links you put out come from `business.company.signupUrl` and `business.bookingLink` (each teammate can override the booking link on the Team page).
- Money is shown with `fmtMoney` / `formatMoney`, in `business.market.currency`.

## Stack

- **Framework:** Next.js 16 (App Router, Turbopack), React 19, TypeScript strict, Tailwind CSS v4.
  - **This may not be the Next.js in your training data.** Check `node_modules/next/dist/docs/` when unsure.
  - `middleware.ts` is at the project root.
  - `params` and `searchParams` are Promises: `const { id } = await params`.
  - Use the global `PageProps<"/route/[id]">` and `LayoutProps<"/route">` types; they are generated, so run `npm run typecheck`.
  - `cookies()` and `headers()` are async.
  - `cacheComponents` is **off**. Pages are dynamic because they read the session cookie, and no `"use cache"` is needed.
- **Database:** Drizzle ORM on Postgres.
  - `const db = await getDb()` from `@/db`, and the tables come from `schema` (`@/db`).
  - Locally it is PGlite (embedded, in `./.data`); in production it is any Postgres through postgres-js (for example Neon).
  - Both support `db.query.<table>.findFirst/findMany`, `db.select()...`, `.returning()` and `onConflictDoNothing/Update`.
  - Counts: `sql<number>\`count(*)::int\``.
  - Dates: the `date` columns are `"YYYY-MM-DD"` strings in the team's time zone (`business.market.timezone`). Moments are `Date` values in `timestamptz` columns.
- **Schema:** `src/db/schema.ts`. To change it: edit the schema, run `npm run db:generate` (writes a migration to `./drizzle`), then `npm run db:migrate`. Keep schema changes small and say why in the migration's commit.

## Shared foundation (change with care)

These files are used everywhere. Change them only when you mean to change behaviour for the whole app:

- `src/config/business.ts` (the business fit) and `src/db/*`
- These `src/lib` files: `auth.ts`, `rbac.ts`, `settings.ts`, `env.ts`, `leads.ts`, `outreach.ts`, `notify.ts`, `email.ts`, `ai.ts`, `dates.ts`, `format.ts`, `vocab.ts`, `score.ts`, `brief-types.ts`, `api-auth.ts`, `dev.ts`, `demo.ts`
- `src/components/ui/*`, `src/components/shell/*`
- `src/app/layout.tsx`, `src/app/(app)/layout.tsx`, `src/app/globals.css`, `middleware.ts`
- `package.json` (prefer what's installed: lucide-react, clsx, date-fns, zod, drizzle-orm and @anthropic-ai/sdk)

## Use the foundation

- **Auth:** at the top of every page and every server action, call `await requirePermission("<perm>")` from `@/lib/auth`.
  - It returns the user (`user.email`, `user.name`, `user.role`, `user.permissions`).
  - It redirects if the user isn't signed in or lacks the permission.
  - Server actions are public endpoints, so **every action checks permission itself**.
  - Use `can(user, "perm")` to hide buttons.
  - The permissions are in `src/lib/rbac.ts`. Admins have everything; members have what an admin ticks on the Team page.
- **Vocabulary:** status lists, domains, channels and the rest are in `@/lib/vocab` (which reads the side labels and domains from the business config). Never hard-code a list that exists there.
- **Dates:** in `@/lib/dates`, always in the team's time zone:
  - `todayIST()`, `weekStart()`, `addDays()`, `daysBetween()`;
  - `fmtDate()`, `fmtDateTime()`, `fmtAgo()`, `fmtLongDate()`;
  - `istDateTime(ymd, "HH:MM")` and `toHhmm()`.
  - The "IST" in the names is historical: they use `business.market.timezone`.
- **Formatting:** in `@/lib/format`: `fmtNum`, `fmtPct`, `fmtCompact`, `fmtMoney`, `truncate`, `toHref`, `normEmail`, `fstr`, `optInt`, `optNum`.
- **Leads:** always create them with `addLead()` from `@/lib/leads`. It handles dedupe, the never-email list, never-pitch-twice, scoring, the timeline and Slack. Change status with `setLeadStatus()`, and add notes with `addLeadNote()`.
- **Scoring:** one rulebook in `src/lib/score.ts`. Claude only fills in a fact sheet (with quotes from the post); the code turns it into gates, Fit (A-D), Intent (1-4) and a tier (Hot, Warm, Grow, Park, Reject). Business values come from `business.scoring` and `business.minDealSize`.
- **Sending email:** only `sendOutboxItems(ids, user.email)` and `checkDraft()` from `@/lib/outreach`. Never call Resend directly for lead emails.
- **Claude API:** `parseWithClaude({ schema, system, prompt, images?, effort? })` and `aiEnabled()` from `@/lib/ai`.
  - Always handle `aiEnabled() === false` with a manual fallback and a "Claude isn't connected yet" note.
  - Prompts describe the business from `business` (company, ICP, buying signals, services, voice), never from hard-coded text.
- **Settings:** `getSetting` / `getSettings` / `setSetting` from `@/lib/settings`.
- **Connected integrations:** `integrations()` from `@/lib/env`. These are yes/no flags only; never show key values.

## UI kit (`@/components/ui`)

- **Layout:** `PageHeader` (title, eyebrow, description, actions), `Card` (pass `sticker` for the one hero card per page), `CardHeader`, `CardBody`.
- **Tables:** `Table` / `THead` / `TH` / `TR` / `TD`.
- **Status:** `Badge`, `StatusPill` (it colours any status word), `ScorePill` (0-6).
- **Forms:** `Field`, `FormGrid`, `Input`, `Textarea`, `Select` (options as strings or `{value,label}`, plus `placeholder`), `Checkbox`, and `SubmitButton` (a client component with a pending state).
- **Buttons:** `Button`, `ButtonLink`, `buttonClass()`.
- **Page parts:** `EmptyState`, `Notice` (info / warn / ok / bad), `Stat`, `StatGrid`, `TabNav` (link tabs), `KeyValue`, `ExtLink`, `SectionTitle`.
- **Icons:** `lucide-react`.

Look (see `src/app/globals.css` and `docs/UI.md`):
- **Colours:**
  - a warm neutral page `bg-cream`, white cards `bg-paper`, ink text `text-ink`;
  - muted text `text-muted`, lines `border-line`;
  - ONE accent (`text-brand-text` for text and links, `bg-brand`, `bg-brand-soft`), set as CSS variables;
  - status colours `ok` / `warn` / `bad` / `idle` (each also has a `-soft` variant).
- **Fonts:** `font-display` (Funnel Display) for headings and big numbers, and the default sans (Plus Jakarta Sans) for everything else. `font-serif italic` (Instrument Serif) is for a rare emphasis word only. All three are bundled in `src/fonts`.
- **Cards:** rounded-[var(--radius-sticker)]. The sticker shadow is `shadow-[var(--shadow-sticker)]` with `border-2 border-ink`; use it sparingly.
- **Phones:** everything must work on a phone (~390px wide).
  - Use responsive grids.
  - Tables already scroll sideways.
  - Forms are one column on small screens.
- **No glow, no gradients, no emoji in UI copy.** Keep it calm, dense and readable, like a good internal tool.

## Patterns

- **Server components by default.** Fetch data directly in the page with Drizzle.
- **Small client components** only for interactivity (select-all checkboxes, a screenshot resizer, copy buttons).
- **Mutations are server actions** in an `actions.ts` file next to the page (`"use server"`).
  - Validate inputs: use zod or the `fstr` / `optInt` helpers, and clamp lengths.
  - Then call `revalidatePath(...)` and `redirect(...)` from `next/navigation` and `next/cache` as needed.
  - For forms that need inline errors, use `useActionState`.
- **Filters** live in the URL (`?status=New&domain=Payroll&q=...`), using plain GET `<form>`s or links. That way they work without JS, and pages can be bookmarked.
- **Empty states** say what will fill the page and how. For example: "Claude adds leads here every hour once the listeners are connected."
- **Never invent numbers** in the UI. Show "–" when there's no data.
- **Copy rules:** what your company is and how it talks come from `business.company` and `business.voice`. Keep claims true; never promise results in UI copy or drafts.
- **No automation on LinkedIn**, ever. Links to LinkedIn profiles are plain links for a person to open; DMs are sent by hand.

## Testing locally

Run one dev server at a time: the local database (PGlite) is single-process, and a second `next dev` or `next build` against the same `./.data` folder can corrupt it.

1. Start it with `npm run dev`, then sign in with curl (local only):
   ```
   curl -s -c /tmp/jar -o /dev/null "http://localhost:3000/api/dev/login?email=admin@example.com"
   ```
   Use an address listed in `ADMIN_EMAILS`. Then fetch pages with `curl -s -b /tmp/jar http://localhost:3000/leads`. Check the status (`-w "%{http_code}"`) and look for error text.
2. Fake demo data: open `http://localhost:3000/api/dev/seed-demo` (local only). All of it is fake: names start with "Demo" and emails are @example.com.
3. Typecheck: run `npm run typecheck` from the project folder. It must pass before you finish.
4. Lint the files you changed: `npx eslint <your paths>`.
5. Server errors appear in HTML responses as Next's error overlay text. Grep the HTML for "Error" or "Unhandled".

When you're done, note:
- the files you created or changed;
- what you tested and how;
- anything you couldn't do;
- any change you made to a shared foundation file, and why.
