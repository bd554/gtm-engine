import { Badge, Card, PageHeader } from "@/components/ui";
import { WeeklyUpload } from "@/components/intake/weekly-upload";
import { AccountNumbersButton } from "@/components/content/account-numbers";
import { ALL, InboundDashboardView } from "@/components/content/inbound-dashboard";
import { aiEnabled } from "@/lib/ai";
import { aiBudget } from "@/lib/ai-budget";
import { can, requirePermission } from "@/lib/auth";
import { getAccounts, inboundDashboard, sortPlatforms } from "@/lib/content-metrics";
import type { InboundDashboard } from "@/lib/content-metrics";
import { fmtDate, parseYmd, todayIST } from "@/lib/dates";
import { COMPANY_OWNER, ownerKeyFor } from "@/lib/owners";
import { teammates, type Teammate } from "@/lib/people";
import type { SocialAccount } from "@/db/schema";
import { PLATFORMS } from "@/lib/vocab";

export const metadata = { title: "Inbound" };

function one(v: string | string[] | undefined): string {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

/** Why Claude can't read uploads right now, or "" when it can. */
async function claudeBlocked(): Promise<string> {
  if (!aiEnabled()) return "Claude isn't connected to the GTM engine yet.";
  const b = await aiBudget();
  if (!b.over) return "";
  return b.limit === "day"
    ? "Today's Claude limit is used up. Try again after midnight, or raise the limit in Settings."
    : "This month's Claude budget is used up. Raise it in Settings, or it resets on the 1st.";
}

export default async function InboundPage({ searchParams }: PageProps<"/inbound">) {
  const user = await requirePermission("inbound.view");
  const canEdit = can(user, "inbound.edit");
  const sp = await searchParams;
  const me = ownerKeyFor(user);
  const today = todayIST();
  const isSunday = parseYmd(today).getUTCDay() === 0;

  // The two switches: whose accounts, then which channel. Both live in the URL.
  let allAccounts: SocialAccount[] = [];
  let team: Teammate[] = [];
  try {
    const [accounts, teammatesResult] = await Promise.all([getAccounts(), teammates()]);
    allAccounts = accounts;
    team = teammatesResult;
  } catch (error) {
    console.error("InboundPage database error:", error);
  }
  const teamKeys = team.map((t) => ownerKeyFor({ name: t.name, email: t.email }));
  const rank = (k: string) => (k === me ? -1 : teamKeys.includes(k) ? teamKeys.indexOf(k) : 1000);
  const people = [...new Set(allAccounts.map((a) => a.owner))]
    .filter((o) => o && o !== COMPANY_OWNER)
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const whoseKeys = [ALL, COMPANY_OWNER, ...people];
  const channelKeys = [ALL, ...sortPlatforms([...PLATFORMS, ...allAccounts.map((a) => a.platform)])];

  // Old links (?scope=<name>) still open the right person.
  const rawWhose = one(sp.whose) || one(sp.scope);
  const whose = whoseKeys.includes(rawWhose) ? rawWhose : ALL;
  const rawChannel = one(sp.channel);
  const channel = channelKeys.includes(rawChannel) ? rawChannel : ALL;
  const platform = channel === ALL ? null : channel;
  const owners = whose === ALL ? null : [whose];

  // Initialize fallback values used in catch block
  const emptyDashboard: InboundDashboard = {
    weekStart: "",
    platform: null,
    thisWeek: { posts: 0, withNumbers: 0, impressions: null, engagement: { num: 0, den: 0 }, engagements: null, clicks: null, newFollowers: null },
    lastWeek: { posts: 0, withNumbers: 0, impressions: null, engagement: { num: 0, den: 0 }, engagements: null, clicks: null, newFollowers: null },
    bars: { weeks: [], values: [] },
    trend: [],
    followersByWeek: [],
    platforms: [],
    accounts: [],
    followers: null,
    best: [],
    lastNumbersAt: null,
  };
  let d: InboundDashboard = emptyDashboard;
  let blocked = "";
  try {
    [d, blocked] = await Promise.all([inboundDashboard(owners, today, 10, { platform }), canEdit ? claudeBlocked() : ""]);
  } catch (error) {
    console.error("InboundPage inboundDashboard error:", error);
  }

  const inView = allAccounts.filter((a) => (!owners || owners.includes(a.owner)) && (!platform || a.platform === platform));

  return (
    <>
      <PageHeader title="Inbound" description="How our posts are doing. Pick whose accounts and which channel." />

      <Card sticker={isSunday} className="mb-6">
        <div className="grid grid-cols-1 gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] lg:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-[18px] font-semibold tracking-[-0.01em] text-ink">Weekly review</h2>
              {isSunday ? <Badge tone="brand">Today</Badge> : null}
            </div>
            <p className="mt-1 text-[14px] text-ink-2">
              Sundays at 11 pm: drop the week&apos;s screenshots and exports (Excel, CSV, PDF). Claude puts each post on the content calendar with its numbers.
            </p>
            <p className="mt-1 text-[13px] text-muted">{d.lastNumbersAt ? `Numbers last added ${fmtDate(d.lastNumbersAt)}.` : "No numbers yet."}</p>
            {canEdit ? (
              <div className="mt-3">
                <AccountNumbersButton today={today} />
              </div>
            ) : null}
          </div>
          {canEdit ? (
            <WeeklyUpload compact={!isSunday} blocked={blocked} />
          ) : (
            <p className="text-[13.5px] text-muted">Someone who can plan posts does the weekly upload.</p>
          )}
        </div>
      </Card>

      <InboundDashboardView
        d={d}
        me={me}
        whose={whose}
        channel={channel}
        whoseKeys={whoseKeys}
        channelKeys={channelKeys}
        accountsInView={inView.length}
        isSunday={isSunday}
      />
    </>
  );
}
