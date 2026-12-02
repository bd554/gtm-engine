/**
 * Your business, in one place.
 *
 * Everything the app and its Claude prompts need to know about the company it
 * finds leads for lives here: who you are, who you sell to, what counts as a
 * buying signal, what you deliver, how the scoring rulebook weighs a lead and
 * how your outreach sounds.
 *
 * EVERYTHING BELOW HAS BEEN CONFIGURED FOR YOUR BUSINESS.
 * Business name: Infinite IT Solutions
 * Priority markets: Real estate, Solar (UK, US, UAE, Australia, US)
 */

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

/** How close a product or service is to the heart of what you sell. */
export type ServiceRing = "core" | "adjacent";

export type Service = {
  /** Short, plain name. The post check picks one of these for every lead. */
  name: string;
  /** The group it sits under. Groups double as the lead "domain" list in the app. */
  group: string;
  /** core = what you sell best; adjacent = you can do it, but it isn't the main thing. */
  ring: ServiceRing;
  /** What it covers, in a few words, for Claude's prompt. */
  covers: string;
};

/** A choice the post check makes, with the points the rulebook gives it. */
export type ScoredOption = {
  /** Stored value (lower_snake_case). Don't rename keys once you have leads. */
  key: string;
  /** Shown in the app and in the score explanation. */
  label: string;
  /** Points towards Fit (buyers, deal shapes) or Intent (ask types). */
  points: number;
  /** What it means, for Claude's prompt. */
  describe: string;
};

export type AskType = ScoredOption & {
  /**
   * ask = they asked for what you sell (or for recommendations);
   * hire = they're hiring an employee for the job instead (a buying signal, never Hot);
   * trigger = no ask, but news that usually means a need (funding, growth, a launch);
   * none = no ask at all.
   */
  kind: "ask" | "hire" | "trigger" | "none";
};

export type DealShape = ScoredOption & {
  /** True for a full-time hire: never Hot. */
  hire?: boolean;
  /** True for ongoing or repeat work: adds the "repeat need" points. */
  repeat?: boolean;
};

export type RedFlag = {
  key: string;
  /** The reject reason shown in Leads → Rejected. */
  reason: string;
  /** When it applies, for Claude's prompt. */
  describe: string;
};

export type BusinessConfig = {
  appName: string;
  appTagline: string;
  company: { name: string; pitch: string; tagline: string; website: string; signupUrl: string; about: string; proofPoints: string[] };
  market: { name: string; adjective: string; currency: string; locale: string; timezone: string; utcOffset: string; evidence: string; notInMarket: string };
  icp: string;
  buyingSignals: string[];
  alwaysReject: string[];
  accountToGrow: string;
  hiringNote: string;
  services: Service[];
  outsideWork: { pattern: RegExp; label: string }[];
  outsideWorkSummary: string;
  minDealSize: number;
  budgetPeriod: string;
  scoring: {
    buyers: ScoredOption[];
    posterRoles: { key: string; describe: string }[];
    askTypes: AskType[];
    dealShapes: DealShape[];
    redFlags: RedFlag[];
    budgetTiers: { min: number; points: number }[];
    maxAgeDays: { ask: number; hire: number; trigger: number };
  };
  sides: Record<"client" | "freelancer", { label: string; plural: string; describe: string }>;
  sender: { name: string; firstName: string; title: string; email: string };
  bookingLink: string;
  senderPage: {
    primaryLabel: string;
    primaryDescription: string;
    bookLabel: string;
    bookDescription: string;
    footerText: string;
    footerLinkLabel: string;
    footerUrl: string;
  };
  voice: {
    persona: string;
    messageShape: string[];
    emailShape: string[];
    rules: string[];
    bannedPhrases: string[];
    exampleDm: string;
    exampleComment: string;
    exampleEmail: string;
  };
};

/* ------------------------------------------------------------------ */
/* The config                                                          */
/* ------------------------------------------------------------------ */

export const business: BusinessConfig = {
  appName: "Infinite IT Solutions GTM Engine",
  appTagline: "Find leads who need AI solutions. Score them. Draft replies. Track to win.",

  company: {
    name: "Infinite IT Solutions",
    pitch: "AI automation, digital marketing, and creative services for real estate, solar, healthcare, and service businesses across the US, UK, UAE, Australia and Canada.",
    tagline: "Automation that drives growth.",
    website: "https://infiniteitsolutions.com",
    signupUrl: "https://infiniteitsolutions.com/book-a-call",
    about:
      "We build and implement custom AI solutions for businesses: AI calling agents, process automation, SEO, digital marketing, video production, web and app development. We specialize in helping real estate agents, solar companies, dental practices, construction businesses, and business coaches scale with automation. We focus on US, UK, UAE, Australia, Canada and other English-speaking markets. Our pricing starts at $800/month or custom project-based engagement.",
    proofPoints: [
      "AI calling agents that handle 50+ calls daily with 80%+ connection rates",
      "SEO and digital marketing campaigns that deliver 3x ROI",
      "Custom web and app solutions integrated with existing workflows",
    ],
  },

  market: {
    name: "English-speaking markets (US, UK, UAE, Australia, Canada, New Zealand, Ireland, Netherlands, Nordics)",
    adjective: "English-speaking",
    currency: "USD",
    locale: "en-US",
    timezone: "America/New_York",
    utcOffset: "-05:00",
    evidence:
      "USD budgets, US/UK/Australian domains, English language, mentions of Realtor.com, Zillow, Rightmove, PropertyGuru, local news sites, +1, +44, +61, +971, +64, +20 or +353 country codes, \"US-based\", \"UK-based\", \"Australia-based\", Canadian provinces",
    notInMarket: "budgets only in EUR, Asian languages, non-English domains, references to local Asian/Latin markets only",
  },

  icp: "The owner, founder, CEO, or marketing director of a real estate brokerage, solar installation company, dental practice, manufacturing business, cleaning service, business coach, plumber, electrician, HVAC company, luxury car/yacht rental, holiday home operator, or e-commerce D2C brand with 50+ employees that has received funding or is scaling. Looking for AI automation, digital marketing, SEO, or modernized web/app presence.",

  buyingSignals: [
    "Asks for AI automation, SEO, digital marketing, video production, web development, or app development services.",
    "Complains about their current marketing/tech setup not scaling, or wasting time on manual processes.",
    "Wants to switch from their current provider or tool.",
    "Announces funding round, growth (new location, new product), or hiring (signals they need efficiency).",
    "Mentions needing AI calling agents to follow up on leads.",
  ],

  alwaysReject: [
    "Vendors, agencies or consultants advertising their own services (competitors selling).",
    "Students or job seekers asking for career advice.",
    "Individuals with no company (freelancers asking about their own taxes).",
    "Recruiters or staffing firms hiring for unnamed clients.",
    "Posts that are already solved (\"we found a solution, thanks\").",
    "Giveaways, engagement bait, surveys, spam.",
    "Non-English posts or non-English speaking companies.",
  ],

  accountToGrow:
    "A company that mentions significant growth (funding, new office, new market expansion) but hasn't asked for services yet. Good for future follow-up. Example: \"Just closed Series A\" or \"Opening office in Dubai\".",

  hiringNote:
    "A company hiring a marketing manager, developer, or operations person for a role your service can automate is a buying signal - they need someone to handle the work efficiently.",

  services: [
    { name: "AI Calling Agents", group: "AI Automation", ring: "core", covers: "voice AI systems that handle inbound calls, follow up leads, schedule appointments, answer FAQs" },
    { name: "Process Automation", group: "AI Automation", ring: "core", covers: "automating repetitive workflows with AI tools, Zapier integrations, chatbot systems" },
    { name: "SEO & Digital Marketing", group: "Marketing", ring: "core", covers: "search engine optimization, Google Ads, social media marketing, content marketing" },
    { name: "Video Production", group: "Creative", ring: "core", covers: "explainer videos, product demos, social media content, corporate videos" },
    { name: "Video Editing", group: "Creative", ring: "core", covers: "short-form content for social media, highlight reels, marketing videos" },
    { name: "Web Development", group: "Tech", ring: "core", covers: "custom websites, landing pages, WordPress sites, website rebuilds" },
    { name: "App Development", group: "Tech", ring: "core", covers: "custom web apps, mobile apps, CRM dashboards, internal tools" },
    { name: "E-commerce Sites", group: "Tech", ring: "adjacent", covers: "Shopify stores, product listing sites, checkout optimization" },
  ],

  outsideWork: [
    { pattern: /\b(paid internship|intern)?\s*promotion|cv\s*writing|resume\s*help|resume\s*writing|interview\s*prep|linkedin\s*profile\s*improvement|linkedin\sgrowth|linkedin\s*promo|linkedin\s*strategy|linkedin\smanagement|social\s*media\b/i, label: "job/internship related services" },
    { pattern: /\b(consulting firm|agencies|freelancer network|marketplace|platform for freelancers|hub|connect|matchmaking|recruiting|staffing|hr services|people ops|talent acquisition|headhunting)\b/i, label: "business matching/recruiting platforms" },
    { pattern: /\b(bookkeeping|accounting|tax\s*service|tax\s*filing|financial\s*auditing|payroll\s*service|payroll\s*software|payroll\s*bureau|payment\s*processor|payment\s*gateway|payment\s*gateway\s*setup|woocommerce|shopify|ecwid|square|stripe|paypal|tiktok|shopify|shopify\s*plus|shopify\s*plus|ecommerce|ecommerce\s*store|ecommerce\s*platform|marketplace|marketplace\s*listing|marketplace\s*setup|dropshipping|dropshipping\s*help|ecommerce\s*marketing|ecommerce\s*solved|ecommerce\s*problem|ecommerce\s*solution|ecommerce\s*automation|ecommerce\s*seo|ecommerce\s*paid\s*ads|ecommerce\s*ppc|ecommerce\s*traffic|ecommerce\s*growth|ecommerce\s*strategy|ecommerce\s*consultant|ecommerce\s*expert|ecommerce\s*agency|ecommerce\s*freelancer)\b/i, label: "e-commerce platform services" },
    { pattern: /\b(enterprise\s+software|enterprise\s+solution|enterprise\s+saas|enterprise\s+tool|enterprise\s+software)\s+(implementation|setup|migration|customization|consulting|training|support)\b/i, label: "enterprise software implementation" },
    { pattern: /\b(employer\s+of\s+record|eor|peo|global\s+payroll|payroll\s+international|payroll\s+multi\s+country|payroll\s+global|global\s+employment|global\s+payroll\s+service)\b/i, label: "global payroll/EOR services" },
    { pattern: /\b(web\s+hosting|dns|domain\s+registration|ssl\s+certificate|cloud\s+hosting|cloud\s+computing|aws\s+consulting|aws\s+setup|aws\s+development|aws\s+project|aws\s+deploy|aws\s+server|aws\s+cloudfront|aws\s+s3|aws\s+ec2|azure\s+cloud|azure\s+consulting|google\s+cloud|google\s+cloud\s+platform|gcp\s+consulting|lambda|serverless|function\s+as\s+a\sservice|serverless\s+computing)\b/i, label: "basic hosting/domain services" },
    { pattern: /\b(stock\s+market|stock\s+trading|cryptocurrency\s+trading|crypto\s+trading|forex\s+trading|options\s+trading|day\s+trading|investment\s*fund|hedge\s+fund|private\s+equity|venture\s+capital|angel\s*investor|vc\s+fund)\b/i, label: "stock/crypto trading services" },
    { pattern: /\b(school\s*software|school\s*management\s*software|school\s*database|student\s*management|university\s*solution|campus\s*solution|edtech|education\s*technology)\b/i, label: "education/school software" },
    { pattern: /\b(government\s+contracting|government\s+software|government\s+solution|govtech|public\s*sector\s*software|government\s*vendor)\b/i, label: "government contracting" },
  ],
  outsideWorkSummary:
    "job promotions, consulting firm networking, general accounting/bookkeeping, enterprise software implementation, EOR/global payroll, basic web hosting, stock/crypto trading, education software, government contracting",

  minDealSize: 800,
  budgetPeriod: "a month",

  scoring: {
    buyers: [
      { key: "real_estate", label: "real estate business", points: 30, describe: "real estate agent, brokerage, property management, REO, mortgage company" },
      { key: "solar", label: "solar business", points: 30, describe: "solar installer, solar company, solar energy, renewable energy, solar panels" },
      { key: "healthcare", label: "healthcare business", points: 25, describe: "dental clinic, medical practice, hospital, healthcare provider" },
      { key: "hospitality", label: "hospitality business", points: 25, describe: "luxury car rental, yacht rental, holiday home operator, hotel, Airbnb" },
      { key: "manufacturing", label: "manufacturing", points: 20, describe: "manufacturing, industrial, production, factory, assembly" },
      { key: "service_business", label: "service business", points: 20, describe: "plumber, electrician, HVAC, cleaning, business coach, local service" },
      { key: "ecommerce", label: "e-commerce D2C", points: 25, describe: "D2C brand, online store, product-based business with 50+ employees" },
      { key: "startup_funded", label: "funded startup", points: 25, describe: "startup that raised money, received funding, is scaling fast" },
      { key: "small_business", label: "small business", points: 10, describe: "small business under 50 employees" },
      { key: "enterprise", label: "large business", points: 5, describe: "enterprise or very large company" },
      { key: "unknown", label: "buyer unclear", points: 5, describe: "the post gives no sign of who is buying" },
    ],

    posterRoles: [
      { key: "founder", describe: "founder, owner, CEO, president" },
      { key: "marketing", describe: "marketing director, growth lead, digital marketing manager" },
      { key: "ops", describe: "operations, CTO, tech lead, digital transformation lead" },
      { key: "sales", describe: "sales director, head of sales, business development" },
      { key: "recruiter", describe: "recruiter or staffing firm posting for someone else" },
      { key: "other", describe: "anyone else at the company" },
      { key: "unknown", describe: "can't tell" },
    ],

    askTypes: [
      { key: "direct_ask", kind: "ask", label: "asked for AI services", points: 40, describe: "asks for AI automation, digital marketing, SEO, video production, web/app dev" },
      { key: "recommendation", kind: "ask", label: "asked for recommendations", points: 35, describe: "asks people to recommend AI/marketing/creative services" },
      { key: "complaint", kind: "ask", label: "complained about current situation", points: 25, describe: "complains about current setup, manual processes, or lack of growth" },
      { key: "hiring", kind: "hire", label: "hiring for AI/tech role", points: 15, describe: "hiring a developer, AI specialist, or marketing person - signals they need efficiency" },
      { key: "trigger", kind: "trigger", label: "growth trigger", points: 15, describe: "no ask but news: raised funding, new location, new product launch" },
      { key: "none", kind: "none", label: "no ask", points: 0, describe: "nothing above" },
    ],

    dealShapes: [
      { key: "first_engagement", label: "first engagement", points: 15, describe: "first AI/marketing service from this type of business" },
      { key: "switch", label: "switching providers", points: 15, describe: "replacing their current provider or tool" },
      { key: "add_on", label: "additional service", points: 10, describe: "adding AI calling or automation on top of existing marketing" },
      { key: "full_time", label: "full-time replacement", points: 8, hire: true, describe: "hiring a person that your service could automate" },
      { key: "unknown", label: "need unclear", points: 10, describe: "can't tell" },
    ],

    redFlags: [
      { key: "competitor", reason: "Another AI/tech service provider selling.", describe: "another AI, automation, marketing agency claiming the same services" },
      { key: "recruiter", reason: "A recruiter or staffing firm, not the buyer.", describe: "a recruiter or staffing firm posting for an unnamed client" },
      { key: "job_seeker", reason: "A job seeker or student, not a buyer.", describe: "someone looking for a job, an internship or career advice" },
      { key: "free_only", reason: "Wants it free only.", describe: "says it must be free, or has no budget at all" },
      { key: "solved", reason: "Already solved.", describe: "says they already found a solution or provider" },
      { key: "spam", reason: "Spam or engagement bait.", describe: "giveaways, random questions, surveys, or clearly not a legitimate business query" },
      { key: "education", reason: "Education/school software.", describe: "university, school, or edtech solution posts" },
    ],

    budgetTiers: [
      { min: 5000, points: 25 },
      { min: 3000, points: 20 },
      { min: 1500, points: 15 },
      { min: 800, points: 10 },
    ],

    maxAgeDays: { ask: 14, hire: 30, trigger: 45 },
  },

  sides: {
    client: { label: "Client", plural: "Clients", describe: "businesses that might buy AI, marketing or web services from you" },
    freelancer: { label: "Partner", plural: "Partners", describe: "web agencies, marketing agencies, or freelancer networks that could refer or white-label" },
  },

  sender: {
    name: "Your Name",
    firstName: "Your Name",
    title: "Founder, Infinite IT Solutions",
    email: "bd@infiniteitindia.com",
  },

  bookingLink: "https://calendly.com/your-name/30min",

  senderPage: {
    primaryLabel: "Book a Strategy Call",
    primaryDescription: "Let's discuss how AI automation or digital marketing can drive growth for your business.",
    bookLabel: "Book 15 minutes",
    bookDescription: "Pick a time that suits you, and tell me what growth challenges you're facing.",
    footerText: "Looking for a referral partner?",
    footerLinkLabel: "Become a Partner",
    footerUrl: "https://infiniteitsolutions.com/partners",
  },

  voice: {
    persona: "founder of Infinite IT Solutions, reaching out personally",
    messageShape: [
      "Them first: one specific, true thing about their business or post.",
      "Their need: something you noticed about their challenge.",
      "Who you are: solving this with AI automation, digital marketing, or creative services at Infinite IT Solutions.",
      "A soft offer: would love to help or connect. No link unless asked.",
    ],
    emailShape: [
      "Open personal: what you noticed about their business, and one easy question.",
      "Then their need: the challenge you've spotted.",
      "Name Infinite IT Solutions with its approach: AI automation and digital growth that drives results.",
      "ONE link with two soft options: [see how it works, or book 15 minutes with me]({page}).",
      "A light, specific closing, then the sign-off.",
    ],
    rules: [
      "Warm, confident, and consultative; never needy or apologetic.",
      "Every line must be true: never invent facts about them or about us.",
      "No discounts, no promises about speed or results, no bullet points, no hashtags.",
      "At most one emoji.",
      "Ask discovery questions, don't just pitch services.",
    ],
    bannedPhrases: ["hope this finds you well", "amazing", "game-changer", "just checking in", "sorry to bother", "no worries if not", "Saw your post"],
    exampleDm:
      "Hey Alex, love how you're scaling SolarTech across the Southeast. Saw you're looking for ways to handle more leads without hiring more SDRs. I built AI calling agents that handle 50+ calls daily with 80%+ connection rates for solar companies like yours. Would love to share what's worked, or just connect!",
    exampleComment:
      "Congrats on the new funding, Priya! Scaling from 10 to 50 solar installs is exciting - the first thing that gets manual is lead follow-up. I've built AI calling agents that handle 50+ calls daily with 80%+ connection rates. Happy to share what's worked.",
    exampleEmail:
      "Hey Sarah,\n\nNot a pitch, at least not to start with. Coastal Solar's expansion into Florida is a smart move. Was the lead intake process something you were noticing could scale?\n\nI noticed you're hiring for a marketing coordinator. I built AI calling agents for solar companies that handle 50+ calls daily with 80%+ connection rates, so that person spends time on high-value work instead of manual follow-up.\n\nIf it helps, [see how it works, or book 15 minutes with me]({page}).\n\nEither way, excited to see Florida come online.\n\nYour Name\nFounder, Infinite IT Solutions",
  },
};

/* ------------------------------------------------------------------ */
/* Small helpers on top of the config                                  */
/* ------------------------------------------------------------------ */

/** The lead domains the app offers: the service groups, then "Other". */
export const BUSINESS_DOMAINS: readonly string[] = [...new Set(business.services.map((s) => s.group)), "Other"];

/** "Founder, Infinite IT Solutions": the second line of the default sign-off. */
export function signOffTitle(title: string = business.sender.title): string {
  return `${title}`;
}

/** Replace {company}, {tagline}, {sender}, {first} and {page} in a config string. */
export function fillTemplate(text: string, vars: Partial<Record<"company" | "tagline" | "sender" | "first" | "page", string>> = {}): string {
  const all: Record<string, string> = {
    company: business.company.name,
    tagline: business.company.tagline,
    sender: business.sender.name,
    first: business.sender.firstName,
    ...vars,
  };
  return text.replace(/\{(company|tagline|sender|first|page)\}/g, (m, k: string) => all[k] ?? m);
}

/** A money amount in the market's currency, formatted for its locale. */
export function formatMoney(n: number): string {
  return new Intl.NumberFormat(business.market.locale, { style: "currency", currency: business.market.currency, maximumFractionDigits: 0 }).format(n);
}