/**
 * Clearly fake demo data for LOCAL testing only (every name starts with "Demo",
 * every email is @example.com). Loaded via /api/dev/seed-demo, which only works
 * under `next dev` on the local database. Never runs in production.
 */
import "server-only";
import { sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { business } from "@/config/business";
import { addDays, istDateTime, todayIST, weekStart } from "./dates";
import { COMPANY_OWNER } from "./owners";
import type { BriefContent } from "./brief-types";

export async function seedDemo(): Promise<string> {
  const db = await getDb();
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.leads);
  if (n > 0) return "Demo data skipped: leads already exist.";

  const today = todayIST();
  const d = (days: number) => addDays(today, days);
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);

  const clientLeads = [
    { name: "Demo Priya", company: "Demo Clinics", city: "Pune", role: "Founder", domain: "Payroll", source: "SnitchFeed", signalType: "Public ask", status: "New", fit: 3, signal: 3, email: "priya@example.com", emailStatus: "Verified", emailSource: "Hunter", signalLink: "https://example.com/post/demo-1", signalText: "We just crossed 60 people across three clinics and payroll is still a spreadsheet. Any payroll software recommendations? Budget around 1.5 lakh a year.", aiSummary: "Clinic chain past 60 people, payroll on spreadsheets, asking for recommendations with a budget. Outgrew spreadsheets.", painPoint: "Outgrew spreadsheets", tone: "playful", createdAt: ago(2) },
    { name: "Demo Rohan", company: "Demo Foods", city: "Pune", role: "Co-founder", domain: "Payroll", source: "TheirStack", signalType: "Job post", status: "MQL", fit: 2, signal: 2, email: "rohan@example.com", emailStatus: "Verified", emailSource: "Apollo", signalLink: "https://example.com/job/demo-2", signalText: "Hiring: Payroll and Compliance Executive, full-time, Pune. 120-person team.", aiSummary: "Hiring a payroll executive for a 120-person team: the software can take the routine work off the new hire.", painPoint: "Hiring for payroll", tone: "straight", createdAt: ago(26) },
    { name: "Demo Neha", company: "Demo Fitloop", city: "Kochi", role: "CEO", domain: "HR core", source: "Google Alerts", signalType: "Funding", status: "Contacted", fit: 3, signal: 2, email: "neha@example.com", emailStatus: "Verified", emailSource: "Crustdata", contactedOn: d(-3), nextStep: "Follow-up 1 if no reply", nextDate: d(0), createdAt: ago(80) },
    { name: "Demo Karthik", company: "Demo Kraft Works", city: "Chennai", role: "Founder", domain: "Payroll", source: "F5Bot", signalType: "Public ask", status: "Replied", fit: 2, signal: 3, email: "karthik@example.com", emailStatus: "Verified", contactedOn: d(-6), createdAt: ago(170) },
    { name: "Demo Aisha", company: "Demo Leafy Labs", city: "Jaipur", role: "HR Lead", domain: "Time", source: "Referral", signalType: "Referral", status: "Call booked", fit: 3, signal: 3, email: "aisha@example.com", emailStatus: "Verified", contactedOn: d(-9), nextStep: "Call", nextDate: d(1), createdAt: ago(240) },
    { name: "Demo Vikram", company: "Demo Spice Route", city: "Lucknow", role: "Owner", domain: "Payroll", source: "Website", signalType: "Inbound", status: "Won", fit: 2, signal: 1, contactedOn: d(-20), wonOn: d(-4), createdAt: ago(600) },
    { name: "Demo Meera", company: "Demo Petals", city: "Surat", role: "Founder", domain: "Finance", source: "LinkedIn comments", signalType: "Public ask", status: "Lost", fit: 1, signal: 2, contactedOn: d(-15), createdAt: ago(500) },
  ];
  const freelancerLeads = [
    { name: "Demo Arjun", domain: "Payroll", stack: "Payroll for 30 client companies", city: "Bengaluru", agency: "Demo & Co. Chartered Accountants", source: "Partner firms", status: "Found", fit: 3, signal: 3, email: "arjun@example.com", emailStatus: "Verified", portfolio: "https://example.com/arjun", createdAt: ago(5) },
    { name: "Demo Sana", domain: "HR core", stack: "HR consulting", city: "Hyderabad", source: "Referral", status: "Contacted", fit: 2, signal: 3, email: "sana@example.com", emailStatus: "Verified", contactedOn: d(-2), createdAt: ago(60) },
    { name: "Demo Dev", domain: "Payroll", stack: "Payroll bureau", city: "Pune", source: "SnitchFeed", status: "Applied", fit: 3, signal: 2, createdAt: ago(200) },
    { name: "Demo Ritu", domain: "Finance", stack: "Bookkeeping for startups", city: "Delhi", source: "Referral", status: "Onboarded", fit: 3, signal: 3, wonOn: d(-1), createdAt: ago(400) },
  ];

  const inserted = await db
    .insert(schema.leads)
    .values([
      ...clientLeads.map((l, i) => ({ ...l, side: "client", score: l.fit + l.signal, dedupeKey: `demo:client:${i}`, addedBy: "demo" })),
      ...freelancerLeads.map((l, i) => ({ ...l, side: "freelancer", score: l.fit + l.signal, dedupeKey: `demo:freelancer:${i}`, addedBy: "demo" })),
    ])
    .returning();
  await db.insert(schema.leadEvents).values(inserted.map((l) => ({ leadId: l.id, type: "created", toStatus: l.status, body: "Demo lead.", actor: "demo", createdAt: l.createdAt })));

  const priya = inserted.find((l) => l.name === "Demo Priya")!;
  const rohan = inserted.find((l) => l.name === "Demo Rohan")!;
  const arjun = inserted.find((l) => l.name === "Demo Arjun")!;
  const sign = business.sender.firstName;
  await db.insert(schema.outbox).values([
    { leadId: priya.id, side: "client", name: priya.name, company: priya.company, toEmail: priya.email, emailStatus: "Verified", type: "First email", subject: "Three clinics, one payroll", body: `Hey Priya,\n\nSaw Demo Clinics just opened its third branch. (Demo text.)\n\n${sign}`, draftedOn: today },
    { leadId: rohan.id, side: "client", name: rohan.name, company: rohan.company, toEmail: rohan.email, emailStatus: "Verified", type: "First email", subject: "Before your payroll hire starts", body: `Hey Rohan,\n\nDemo draft for the payroll executive role.\n\n${sign}`, draftedOn: today },
    { leadId: arjun.id, side: "freelancer", name: arjun.name, company: "", toEmail: arjun.email, emailStatus: "Unverified", type: "First email", subject: "Payroll for your client companies", body: `Hey Arjun,\n\nDemo draft to an unverified address, to test the checks.\n\n${sign}`, draftedOn: today },
  ]);

  await db.insert(schema.contacted).values([
    { side: "client", company: "Demo Fitloop", person: "Demo Neha", email: "neha@example.com", contactedOn: d(-3), channel: "Email", outcome: "No reply" },
    { side: "client", company: "Demo Kraft Studio", person: "Demo Karthik", email: "karthik@example.com", contactedOn: d(-6), channel: "Email + LinkedIn note", outcome: "Replied" },
  ]);
  await db.insert(schema.suppression).values({ kind: "email", value: "nope@example.com", reason: "Opted out", note: "Demo" }).onConflictDoNothing();

  await db.insert(schema.signals).values([
    { source: "snitchfeed", platform: "linkedin", externalId: "demo-s1", url: "https://example.com/li/1", author: "Demo Founder One", title: "", text: "We're a 45-person D2C brand in Nagpur and payroll takes our accountant four days every month. What payroll software do other founders use?", postedAt: ago(1), query: "\"payroll software\" AND (recommend OR \"looking for\")", sourceScore: 0.82 },
    { source: "snitchfeed", platform: "linkedin", externalId: "demo-s2", url: "https://example.com/li/2", author: "Demo Consultant Promo", text: "We run payroll for startups! DM us for the best rates.", postedAt: ago(3), query: "\"payroll\" AND help", sourceScore: 0.31 },
    { source: "f5bot", platform: "reddit", externalId: "demo-s3", url: "https://example.com/r/3", author: "u/demo_builder", title: "Switching from spreadsheets to a payroll tool (India)", text: "80 people, PF and ESI done by hand. Which payroll tool did you switch to?", postedAt: ago(4), query: "payroll in IndianStartups" },
    { source: "snitchfeed", platform: "linkedin", externalId: "demo-s4", url: "https://example.com/li/4", author: "Demo HR Lead", text: "Hiring a payroll manager for our office in Demo City, abroad.", postedAt: ago(6), query: "\"payroll manager\"", status: "rejected", verdict: "Outside the market.", processedAt: ago(5) },
  ]);

  // A demo teammate's account next to the company's own (from the seed).
  const [samLi] = await db
    .insert(schema.socialAccounts)
    .values({ platform: "linkedin", owner: "sam", label: "Demo Sam on LinkedIn", handle: "", url: "", active: true, sortOrder: 99 })
    .returning();
  const accounts = await db.select().from(schema.socialAccounts);
  const coLi = accounts.find((a) => a.platform === "linkedin" && a.owner === COMPANY_OWNER);
  const coIg = accounts.find((a) => a.platform === "instagram" && a.owner === COMPANY_OWNER);
  if (samLi && coLi && coIg) {
    const posts = await db
      .insert(schema.posts)
      .values([
        { accountId: samLi.id, postType: "Series", hook: "Demo: payroll myths, part 3", status: "Posted", format: "Video", postedAt: istDateTime(d(-8), "18:40"), link: "https://example.com/p/1" },
        { accountId: samLi.id, postType: "Founder story", hook: "Demo: why we built the product", status: "Scheduled", format: "Text", scheduledFor: istDateTime(d(1), "09:30") },
        { accountId: coIg.id, postType: "Product update", hook: "Demo: the new employee app in 15 seconds", status: "Edited", format: "Reel", scheduledFor: istDateTime(d(2), "19:00") },
        { accountId: coLi.id, postType: "Behind the build", hook: "Demo: a day of onboarding a customer", status: "Idea", format: "Text" },
        { accountId: coIg.id, postType: "Community", hook: "Demo: customer spotlight", status: "Posted", format: "Carousel", postedAt: istDateTime(d(-3), "20:00"), link: "https://example.com/p/2" },
      ])
      .returning();
    await db.insert(schema.postMetrics).values([
      { postId: posts[0].id, takenAt: ago(24), impressions: 540, reactions: 12, comments: 4, shares: 1, profileVisits: 9, follows: 2, websiteClicks: 3, source: "manual" },
      { postId: posts[4].id, takenAt: ago(12), impressions: 1240, reach: 980, avgWatchSec: 0, reactions: 64, comments: 7, shares: 5, saves: 11, profileVisits: 30, follows: 6, dms: 2, websiteClicks: 8, clientLeads: 1, freelancerSignups: 3, source: "manual" },
    ]);
    await db.insert(schema.accountSnapshots).values([
      { accountId: samLi.id, weekStarting: weekStart(d(-7)), followers: 1500, profileViews: 120, searchAppearances: 45, impressionsWeek: 620 },
      { accountId: coIg.id, weekStarting: weekStart(d(-7)), followers: 400, profileViews: 80, impressionsWeek: 2100 },
    ]);
  }

  const brief: BriefContent = {
    headline: "Demo brief: reply to Demo Karthik and send today's 2 drafts.",
    doToday: ["Review and send 2 drafts in the Outbox", "Call Demo Aisha tomorrow at 11", "Post the Demo founder story on LinkedIn"],
    actionItems: [
      { text: "Reply to Demo Karthik's question about pricing", from: "Gmail: Demo Karthik", link: "", due: today, priority: "high" },
      { text: "Send the invoice details to the accountant", from: "Gmail: Demo CA", link: "", due: "", priority: "normal" },
    ],
    topEmails: [
      { from: "Demo Karthik (Demo Kraft Works)", subject: "Re: moving payroll over", why: "Warm reply: wants to know how the data move works.", link: "", needsReply: true },
      { from: "Demo Bank", subject: "Monthly statement", why: "FYI only.", link: "", needsReply: false },
    ],
    lesson: {
      kind: "marketing",
      title: "Demo lesson: the 'specific person' test for hooks",
      body: "Demo text. A hook works when one specific person reads it and thinks: this is about me.\n- Name the situation, not the category.\n- Use their words.",
      tryThis: "Rewrite tomorrow's LinkedIn hook so it names one situation a growing company's founder is in.",
      sources: [{ title: "Demo source", url: "https://example.com/lesson" }],
    },
    founders: [
      { name: "Demo Founder A", company: "Demo Logistics", role: "Founder", linkedinUrl: "https://example.com/in/a", location: "Pune", why: "Building for small businesses, posts about hiring pain.", note: "Hey A, loved your post on hiring in Pune :)" },
      { name: "Demo Founder B", company: "Demo Edtech", role: "CEO", linkedinUrl: "https://example.com/in/b", location: "Kochi", why: "Kochi founder, growing team.", note: "" },
    ],
    videos: [{ title: "Demo: How to find product-market fit", url: "https://example.com/watch?v=demo1", channel: "Demo Channel", durationMin: 18, why: "Matches this week's focus on first customers.", topic: "Product" }],
    news: {
      entrepreneurial: [{ title: "Demo: Seed funding in India rose this quarter", source: "Demo News", url: "https://example.com/news/1", summary: "Demo summary." }],
      domain: [{ title: "Demo: New labour codes change payroll rules", source: "Demo Tech", url: "https://example.com/news/2", summary: "Demo summary: a chance to talk about compliance." }],
    },
    leads: { clientsAdded: 2, freelancersAdded: 1, emailsDrafted: 3, followUpsDue: 1, publicReplies: 1, crustdataCreditsUsed: 4, notes: "Demo notes." },
    skipped: ["Demo: one listener not set up yet."],
  };
  await db.insert(schema.briefs).values({ date: today, content: brief, summary: brief.headline ?? "" }).onConflictDoNothing();
  await db.insert(schema.briefs).values({ date: d(-1), content: { ...brief, headline: "Demo brief from yesterday." }, summary: "Demo brief from yesterday." }).onConflictDoNothing();
  await db.insert(schema.videos).values(brief.videos.map((v) => ({ url: v.url, title: v.title, channelName: v.channel, durationMin: v.durationMin, why: v.why, topic: v.topic, briefDate: today }))).onConflictDoNothing();
  await db
    .insert(schema.founders)
    .values(brief.founders.map((f) => ({ name: f.name, company: f.company, role: f.role, linkedinUrl: f.linkedinUrl, location: f.location, why: f.why, note: f.note, briefDate: today, dedupeKey: `demo:${f.name}` })))
    .onConflictDoNothing();

  await db.insert(schema.toolUsage).values([
    { date: d(-1), tool: "crustdata", used: 4, balanceAfter: 96 },
    { date: d(-1), tool: "hunter", used: 3 },
    { date: d(-1), tool: "theirstack", used: 9 },
    { date: today, tool: "apollo", used: 5 },
  ]);
  await db.insert(schema.activityLog).values([
    { date: d(-1), side: "client", channel: "LinkedIn DMs", reachedOut: 6, replies: 1, callsBooked: 0, createdBy: "demo" },
    { date: today, side: "freelancer", channel: "Partner firms", reachedOut: 4, replies: 2, callsBooked: 1, createdBy: "demo" },
  ]);
  await db.insert(schema.jobRuns).values({ job: "listeners", status: "ok", stats: { fetched: 4, leads: 1, rejected: 1 }, startedAt: ago(1), finishedAt: ago(1) });

  return "Demo data added.";
}
