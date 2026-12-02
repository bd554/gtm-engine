/**
 * Starting data for a new database: a short, generic set of channels, the
 * playbook (lead types, rules, how it works, the close) and the company's
 * social accounts. `npm run db:seed` adds these only when the tables are empty.
 *
 * It matches the example business in src/config/business.ts (a payroll SaaS).
 * Edit it to fit yours, or change the rows later in the app (Channels, the
 * playbook on the dashboard, Content → Accounts). No real people or handles.
 */
import { business } from "../config/business";

const CUSTOMER = business.sides.client.label;
const PARTNER = business.sides.freelancer.label;

export const SEED_CHANNELS: {
  name: string;
  how: string;
  direction: string;
  side: string;
  leadQuality: string;
  status: string;
  planOfAction: string;
  /** "source" brings leads; "email" finds work emails for leads we already have. */
  kind?: "source" | "email";
}[] = [
  // Outbound: the tools the engine runs. Names match the lead sources, so the Tool calendar can count them.
  { name: "SnitchFeed", how: "LinkedIn, X and Reddit posts that match your searches. The engine pulls them every hour and checks each one.", direction: "Outbound", side: CUSTOMER, leadQuality: "High", status: "Not started", planOfAction: "Answer every fresh ask the same day." },
  { name: "AyeWatch", how: "Public asks on X, sent to the engine as they happen.", direction: "Outbound", side: CUSTOMER, leadQuality: "High", status: "Not started", planOfAction: "Try it, and keep it if it finds real asks." },
  { name: "F5Bot", how: "Reddit keyword alerts by email, moved into the engine by a scheduled task.", direction: "Outbound", side: CUSTOMER, leadQuality: "Medium", status: "Not started", planOfAction: "Review the keywords every two weeks." },
  { name: "Google Alerts", how: "New companies, funding rounds and mentions, read in the daily lead run.", direction: "Outbound", side: CUSTOMER, leadQuality: "Medium", status: "Not started", planOfAction: "A handful of alerts." },
  { name: "Crustdata", how: "Job posts and funded companies, searched in the daily lead run.", direction: "Outbound", side: CUSTOMER, leadQuality: "High", status: "Not started", planOfAction: "Stay inside the daily credit target." },
  { name: "TheirStack", how: "Job posts at companies that fit, from a job data API.", direction: "Outbound", side: CUSTOMER, leadQuality: "High", status: "Not started", planOfAction: "A few jobs a day." },
  { name: "Claude", how: "Runs the engine: checks every post, writes public replies and drafts, and does the morning brief and the daily lead run.", direction: "Outbound", side: CUSTOMER, leadQuality: "High", status: "Active", planOfAction: "Spend capped per day in Settings." },
  { name: "Partner firms", how: `Firms that serve your buyers and could refer or resell (${PARTNER.toLowerCase()}s).`, direction: "Outbound", side: PARTNER, leadQuality: "High", status: "Not started", planOfAction: "One partner conversation a week." },
  // Email finders: counted by lookups (tool_usage), not by leads.
  { name: "Apollo", how: "Finds the right person at a lead's company and their work email. First stop in every email lookup.", direction: "Outbound", side: CUSTOMER, leadQuality: "High", status: "Not started", planOfAction: "First try for every hot lead's email.", kind: "email" },
  { name: "Hunter", how: "Finds a work email from a name and company website, and checks emails before we send.", direction: "Outbound", side: CUSTOMER, leadQuality: "High", status: "Not started", planOfAction: "Second try when Apollo has no email.", kind: "email" },
  { name: "Lusha", how: "Work emails and phone numbers for decision makers.", direction: "Outbound", side: CUSTOMER, leadQuality: "High", status: "Not started", planOfAction: "Third try, for the best leads only.", kind: "email" },
  { name: "Prospeo", how: "Finds a work email from a name and company.", direction: "Outbound", side: CUSTOMER, leadQuality: "High", status: "Not started", planOfAction: "Last try when the others find nothing.", kind: "email" },
  // Inbound: the places people find you.
  { name: "LinkedIn content", how: "Posts from the team and the company page.", direction: "Inbound", side: "Both", leadQuality: "Medium", status: "Active", planOfAction: "3 posts a week, each ending with a question or a clear ask." },
  { name: "Instagram content", how: "Reels and posts from the team and the company.", direction: "Inbound", side: "Both", leadQuality: "Medium", status: "Idle", planOfAction: "Reply to every DM the same day." },
  { name: "X content", how: "Posts and threads from the company account.", direction: "Inbound", side: "Both", leadQuality: "Low", status: "Idle", planOfAction: "Repurpose LinkedIn posts." },
  { name: "Reddit", how: "Real answers and posts in the communities your buyers read.", direction: "Inbound", side: "Both", leadQuality: "Medium", status: "Idle", planOfAction: "Give real answers, never drop links first." },
  { name: "Website", how: "Sign-ups and demo requests.", direction: "Inbound", side: "Both", leadQuality: "High", status: "Active", planOfAction: "Ask every sign-up how they heard about you." },
  { name: "Referral", how: "Customers, partners and friends.", direction: "Inbound", side: "Both", leadQuality: "High", status: "Active", planOfAction: "Ask every happy customer for one name." },
];

type PlaybookSeed = {
  kind: "lead_type" | "rule" | "how_it_works" | "close";
  title: string;
  side: string;
  howToSpot?: string;
  theirPain?: string;
  answer?: string;
  howToSay?: string;
  personalise?: string;
  body?: string;
};

export const SEED_PLAYBOOK: PlaybookSeed[] = [
  {
    kind: "lead_type",
    title: "Outgrew spreadsheets",
    side: CUSTOMER,
    howToSpot: "A founder or HR lead at a company of 20 to 100 people who still runs payroll on spreadsheets or through an outside accountant.",
    theirPain: "\"Payroll takes me three days every month.\" \"One formula breaks and someone's salary is wrong.\"",
    answer: "Payroll, payslips and filings in one place, set up with them in about a week.",
    howToSay: "Payroll that runs itself, so the end of the month stops eating three days.",
    personalise: "Their team size, how they run payroll today, and the exact words of their post.",
  },
  {
    kind: "lead_type",
    title: "Compliance scare",
    side: CUSTOMER,
    howToSpot: "A post about a missed PF, ESI, PT or TDS deadline, a notice, or confusion about a new rule.",
    theirPain: "\"We got a notice for a late filing.\" \"Nobody on the team knows the PT rules for the new state.\"",
    answer: "Filings prepared every month, ready to review, with the rules for each state built in.",
    howToSay: "Every filing ready to review each month, so a deadline never sneaks up again.",
    personalise: "Which filing or rule, and where they're based or expanding.",
  },
  {
    kind: "lead_type",
    title: "Switching tools",
    side: CUSTOMER,
    howToSpot: "A company unhappy with its current payroll or HR tool: support, price, errors or missing features.",
    theirPain: "\"Support takes a week to answer.\" \"We pay for modules we never use.\"",
    answer: "A move-over done with them, with their data brought across.",
    howToSay: "We do the move with you, so switching doesn't cost you a payroll cycle.",
    personalise: "The tool they mention and what went wrong, in their words.",
  },
  {
    kind: "lead_type",
    title: "Hiring for payroll",
    side: CUSTOMER,
    howToSpot: "A job post for a payroll, HR or accounts executive at a growing company.",
    theirPain: "\"We need someone to own payroll.\" \"The founder is still doing salaries.\"",
    answer: "The routine work handled by the software, so the new hire (or the founder) spends time on people.",
    howToSay: "Whoever you hire can spend their time on people, not spreadsheets.",
    personalise: "The job title, the team size, and what the role would own.",
  },
  {
    kind: "lead_type",
    title: "Just funded or growing fast",
    side: CUSTOMER,
    howToSpot: "Funding news, a big hiring push, or a new office or city.",
    theirPain: "\"We're doubling the team this year.\" \"Onboarding is all over email.\"",
    answer: "Onboarding, payroll and leave in one place that grows with the team.",
    howToSay: "Set up once, and every new hire is on payroll from day one.",
    personalise: "The round or launch, what they said they'll spend it on, and their open roles.",
  },
  {
    kind: "lead_type",
    title: "Firm with many clients",
    side: PARTNER,
    howToSpot: "A CA firm, accountant or HR consultant who runs payroll or compliance for several small companies.",
    theirPain: "\"Every client sends attendance in a different format.\" \"Filing season is chaos.\"",
    answer: "One place to run payroll for many client companies, and a partner programme.",
    howToSay: "Run every client's payroll from one place, and earn when they stay with us.",
    personalise: "How many clients they serve and the kind of companies.",
  },
  {
    kind: "rule",
    title: "Rules for every draft",
    side: "Both",
    body:
      "Pick the one or two answers that fit the lead's pain. Never a feature list. Say them in plain words, not feature names. Name the company with its tagline when it fits, then say only the one or two things that matter to this lead. Never promise results, prices or speed you can't stand behind.",
  },
  {
    kind: "how_it_works",
    title: "How it works: customers",
    side: CUSTOMER,
    body:
      "A company signs up, and our team moves their employee data and salary structures over with them in about a week. Each month payroll runs in one place: payslips go out, and PF, ESI, PT and TDS filings are prepared for review. Employees use an app for payslips, leave and reimbursements.",
  },
  {
    kind: "how_it_works",
    title: "How it works: partners",
    side: PARTNER,
    body:
      "A partner firm runs payroll for its client companies from one account, with each client kept separate. Partners earn a share for every client they bring who stays.",
  },
  {
    kind: "close",
    title: "The close (every email)",
    side: "Both",
    body:
      "One soft close tied to them, with one link: the sender's page, which has both the main call to action and the booking link. No P.S. line, and nothing needy (\"if this isn't relevant\", \"no worries if not\"). Opt-outs work through the List-Unsubscribe header and by replying.",
  },
];

export const SEED_ACCOUNTS: { platform: string; owner: string; label: string; handle: string; url: string; active: boolean }[] = [
  { platform: "linkedin", owner: "company", label: `${business.company.name} on LinkedIn`, handle: "", url: "", active: true },
  { platform: "instagram", owner: "company", label: `${business.company.name} on Instagram`, handle: "", url: "", active: true },
  { platform: "x", owner: "company", label: `${business.company.name} on X`, handle: "", url: "", active: false },
];
