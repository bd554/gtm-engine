/**
 * The Inbound dashboard below the weekly review: two
 * switches drive every number, chart and list on it.
 *
 * - Whose: everyone, the company's own accounts, or one teammate's.
 * - Channel: all platforms, or one (LinkedIn, Instagram, X, or any other the
 *   accounts use).
 *
 * Both are links (?whose=priya&channel=linkedin), so a view survives a reload
 * and can be shared. With every channel it shows each platform's share (a
 * donut each for impressions, engagements and followers; tap a slice or row to
 * switch to that platform) and the weekly trend split by platform; with one
 * channel, that channel's trend, followers over time and its accounts.
 */
import Link from "next/link";
import clsx from "clsx";
import { ChevronRight } from "lucide-react";
import { Card, CardBody, CardHeader, EmptyState, Notice, Segmented, Stat } from "@/components/ui";
import { PlatformMark } from "./bits";
import { FollowersLine, platformFill, platformName, ShareBar, StackedWeekBars } from "./charts";
import { ShareDonut, type DonutPart } from "./share-donut";
import { WeekBars } from "./week-bars";
import type { InboundDashboard, PlatformLine } from "@/lib/content-metrics";
import { addDays, fmtDate, toYmd } from "@/lib/dates";
import { fmtCompact, fmtNum, fmtPct } from "@/lib/format";
import { ownerLabel } from "@/lib/owners";
import { PLATFORMS } from "@/lib/vocab";

type Delta = { text: string; good: boolean | null };
type Parts = { num: number; den: number };

const SAME: Delta = { text: "Same as last week", good: null };
export const ALL = "all";

function rate(e: Parts): number | null {
  return e.den > 0 ? e.num / e.den : null;
}

/** "+2 vs last week" */
function countDelta(cur: number | null, prev: number | null): Delta | undefined {
  if (cur === null || prev === null) return undefined;
  const d = cur - prev;
  if (d === 0) return SAME;
  return { text: `${d > 0 ? "+" : "−"}${fmtNum(Math.abs(d))} vs last week`, good: d > 0 };
}

/** "+12% vs last week" */
function pctDelta(cur: number | null, prev: number | null): Delta | undefined {
  if (cur === null || prev === null) return undefined;
  if (prev === 0) return cur > 0 ? { text: "Up from 0 last week", good: true } : SAME;
  const p = Math.round(((cur - prev) / prev) * 100);
  if (p === 0) return SAME;
  return { text: `${p > 0 ? "+" : "−"}${Math.abs(p)}% vs last week`, good: p > 0 };
}

/** "Up from 3.1% last week" */
function rateDelta(cur: Parts, prev: Parts): Delta | undefined {
  const a = rate(cur);
  const b = rate(prev);
  if (a === null || b === null) return undefined;
  const was = fmtPct(prev.num, prev.den);
  if (fmtPct(cur.num, cur.den) === was) return SAME;
  return { text: `${a > b ? "Up" : "Down"} from ${was} last week`, good: a > b };
}

/** "+12 this week" from new followers. */
function followerDelta(n: number | null): Delta | undefined {
  if (n === null) return undefined;
  if (n === 0) return { text: "No change this week", good: null };
  return { text: `${n > 0 ? "+" : "−"}${fmtNum(Math.abs(n))} this week`, good: n > 0 };
}

/** "23 to 29 Nov" */
function weekRange(start: string): string {
  const end = addDays(start, 6);
  const a = fmtDate(start);
  const b = fmtDate(end);
  return start.slice(0, 7) === end.slice(0, 7) ? `${a.split(" ")[0]} to ${b}` : `${a} to ${b}`;
}

/** /inbound with the two switches; "all" is the default, so it's left out of the link. */
export function inboundHref(whose: string, channel: string): string {
  const q = new URLSearchParams();
  if (whose !== ALL) q.set("whose", whose);
  if (channel !== ALL) q.set("channel", channel);
  const s = q.toString();
  return s ? `/inbound?${s}` : "/inbound";
}

const share = (part: number | null, whole: number): number => (part && whole > 0 ? part / whole : 0);
const sumOf = (vals: (number | null)[]): number => vals.reduce<number>((s, v) => s + (v ?? 0), 0);
const pctText = (p: number) => (p > 0 && p < 0.01 ? "<1%" : `${Math.round(p * 100)}%`);
/** "a LinkedIn account", "an Instagram account", "an X account" */
const aOrAn = (word: string) => (/^[aeiouxAEIOUX]/.test(word) ? "an" : "a");

/** "+12% impressions this week" (vs last week), or null when there's nothing to say. */
function weekChange(cur: number | null, prev: number | null): Delta | null {
  if (cur === null || prev === null || prev === 0) return null;
  const p = Math.round(((cur - prev) / prev) * 100);
  if (p === 0) return null;
  return { text: `${p > 0 ? "+" : "−"}${Math.abs(p)}% impressions this week`, good: p > 0 };
}

export function InboundDashboardView({
  d,
  me,
  whose,
  channel,
  whoseKeys,
  channelKeys,
  accountsInView,
  isSunday,
}: {
  d: InboundDashboard;
  /** The signed-in person's owner key ("sam") */
  me: string;
  whose: string;
  channel: string;
  whoseKeys: string[];
  channelKeys: string[];
  /** How many accounts match the two switches */
  accountsInView: number;
  isSunday: boolean;
}) {
  const platform = channel === ALL ? null : channel;
  const whoseLabel = (k: string) => (k === ALL ? "All" : k === me ? "You" : ownerLabel(k));
  const who = (owner: string) => (owner === me ? "You" : ownerLabel(owner));
  const channelName = platform ? platformName(platform) : "";
  const viewLine =
    whose === ALL
      ? platform
        ? `Everyone's ${channelName} accounts`
        : "Everyone's accounts, every channel"
      : platform
        ? `${whose === me ? "You" : ownerLabel(whose)} on ${channelName}`
        : whose === me
          ? "Your accounts, every channel"
          : `${ownerLabel(whose)}'s accounts, every channel`;
  const tw = d.thisWeek;
  const lw = d.lastWeek;
  const missing = tw.posts - tw.withNumbers;

  return (
    <>
      {/* The two switches drive everything below. */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6">
        <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2.5">
          <span className="text-[12.5px] font-medium text-muted">Whose</span>
          <Segmented
            label="Whose accounts"
            className="min-w-0 self-start"
            active={whose}
            items={whoseKeys.map((k) => ({ key: k, label: whoseLabel(k), href: inboundHref(k, channel) }))}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2.5">
          <span className="text-[12.5px] font-medium text-muted">Channel</span>
          <Segmented
            label="Channel"
            className="min-w-0 self-start"
            active={channel}
            items={channelKeys.map((k) => ({
              key: k,
              label: k === ALL ? "All" : platformName(k),
              href: inboundHref(whose, k),
              // Names only on a phone, so all four fit.
              icon:
                k === ALL ? undefined : (
                  <span className="hidden sm:inline-flex">
                    <PlatformMark platform={k} small />
                  </span>
                ),
            }))}
          />
        </div>
      </div>

      <div className="mb-3">
        <h2 className="font-display text-[18px] font-semibold tracking-[-0.01em] text-ink">
          {isSunday ? "This week" : "This week so far"}{" "}
          <span className="text-[13.5px] font-normal whitespace-nowrap text-muted">{weekRange(d.weekStart)}</span>
        </h2>
        <p className="text-[13px] text-muted">{viewLine}</p>
      </div>

      {!accountsInView ? (
        <Notice tone="info">
          {whose === ALL ? "No one has" : whose === me ? "You don't have" : `${whoseLabel(whose)} doesn't have`} {platform ? `${aOrAn(channelName)} ${channelName} account` : "an account"} in the GTM
          engine yet. The weekly review adds one when it reads a screenshot or export from it, or add it on the{" "}
          <Link href="/content/accounts" className="text-brand-text hover:underline">
            accounts page
          </Link>
          .
        </Notice>
      ) : null}

      {accountsInView ? (
        <>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Stat
            label="Posts published"
            value={fmtNum(tw.posts)}
            delta={countDelta(tw.posts, lw.posts)}
            sub={missing > 0 ? `${missing} still without numbers` : undefined}
          />
          <Stat
            label="Impressions"
            value={tw.impressions === null ? "–" : fmtNum(tw.impressions)}
            delta={pctDelta(tw.impressions, lw.impressions)}
            sub={tw.impressions === null ? "Added in the weekly review" : undefined}
          />
          <Stat
            label="Engagement rate"
            value={fmtPct(tw.engagement.num, tw.engagement.den)}
            delta={rateDelta(tw.engagement, lw.engagement)}
            sub="Likes, comments, shares and saves per impression"
          />
          <Stat
            label="Website clicks"
            value={tw.clicks === null ? "–" : fmtNum(tw.clicks)}
            delta={countDelta(tw.clicks, lw.clicks)}
            sub={tw.clicks === null ? "From posts that show link clicks" : undefined}
          />
          <div className="col-span-2 sm:col-span-1">
            <Stat
              label="Followers"
              value={d.followers === null ? "–" : fmtNum(d.followers)}
              delta={followerDelta(tw.newFollowers)}
              sub={
                d.followers === null
                  ? "From account screenshots or exports"
                  : tw.newFollowers === null
                    ? "Growth shows after two weeks of account numbers"
                    : accountsInView > 1
                      ? "These accounts together, latest count"
                      : "Latest count"
              }
            />
          </div>
        </div>

        {platform ? (
          <OneChannel d={d} channelName={channelName} whose={whose} channel={channel} who={who} />
        ) : (
          <AllChannels d={d} whose={whose} />
        )}

        <Card className="mt-5 overflow-hidden">
          <CardHeader
            title={platform ? `Best ${channelName} posts` : "Best posts"}
            description="Top 5 by likes, comments, shares and saves, last 30 days. Click one to open it on the calendar."
          />
          {d.best.length ? (
            <ol className="border-t border-line/70">
              {d.best.map((b, i) => {
                const day = toYmd(b.postedAt);
                const rateText = b.impressions === null ? "no impressions yet" : `${fmtPct(b.engagement.num, b.engagement.den)} of ${fmtNum(b.impressions)} impressions`;
                return (
                  <li key={b.id} className="border-b border-line/70 last:border-0">
                    <Link href={`/content?month=${day.slice(0, 7)}&post=${b.id}`} className="flex items-start gap-3 px-5 py-2.5 hover:bg-cream/40 sm:items-center">
                      <span className="mt-0.5 w-4 shrink-0 text-[13px] tabular-nums text-muted sm:mt-0">{i + 1}</span>
                      <PlatformMark platform={b.platform} className="mt-0.5 sm:mt-0" />
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-[13.5px] font-medium break-words text-ink sm:line-clamp-1">{b.hook}</span>
                        <span className="block text-[12px] text-muted">
                          {who(b.owner)} · {fmtDate(b.postedAt)}
                          <span className="sm:hidden">
                            {" "}
                            · {fmtNum(b.engagements)} engagements, {rateText}
                          </span>
                        </span>
                      </span>
                      <span className="hidden shrink-0 text-right text-[12.5px] tabular-nums sm:block">
                        <span className="block font-semibold text-ink">{fmtNum(b.engagements)} engagements</span>
                        <span className="block text-muted">{rateText}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          ) : (
            <EmptyState title="No numbers in the last 30 days">The best posts show here after the weekly review.</EmptyState>
          )}
        </Card>
        </>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Channel: All                                                        */
/* ------------------------------------------------------------------ */

function AllChannels({ d, whose }: { d: InboundDashboard; whose: string }) {
  const others = d.platforms.map((p) => p.platform).filter((p) => !(PLATFORMS as readonly string[]).includes(p));
  const color = (p: string) => platformFill(p, others);
  const totalImpressions = sumOf(d.platforms.map((p) => p.impressions));
  const donut = (title: string, pick: (p: PlatformLine) => number | null, unit: string) => {
    const total = sumOf(d.platforms.map(pick));
    const parts: DonutPart[] = d.platforms.map((p) => {
      const v = pick(p) ?? 0;
      return {
        key: p.platform,
        label: platformName(p.platform),
        value: v,
        color: color(p.platform),
        href: inboundHref(whose, p.platform),
        tip: `${platformName(p.platform)}: ${fmtNum(v)} ${unit} (${pctText(share(v, total))}). Show only ${platformName(p.platform)}.`,
      };
    });
    return <ShareDonut title={title} total={fmtCompact(total)} parts={parts} />;
  };
  const anyNumbers = d.platforms.some((p) => p.impressions !== null || p.engagements !== null || p.followers !== null);

  return (
    <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
      <Card className="overflow-hidden">
        <CardHeader title="Share by platform" description="Last 30 days. Followers are the latest count. Tap a platform to see only its numbers." />
        <CardBody className="pt-1">
          {anyNumbers ? (
            <div className="mb-4 grid grid-cols-3 gap-2">
              {donut("Impressions", (p) => p.impressions, "impressions")}
              {donut("Engagements", (p) => p.engagements, "likes, comments, shares and saves")}
              {donut("Followers", (p) => p.followers, "followers")}
            </div>
          ) : null}
          <ul className="-mx-5 border-t border-line/70">
            {d.platforms.map((p) => {
              const s = share(p.impressions, totalImpressions);
              const wow = weekChange(p.week.impressions, p.week.lastImpressions);
              const facts = [
                `${fmtNum(p.posts)} post${p.posts === 1 ? "" : "s"}`,
                p.impressions === null ? "no impressions yet" : `${fmtNum(p.impressions)} impressions`,
                p.engagement.den > 0 ? `${fmtPct(p.engagement.num, p.engagement.den)} engagement` : "",
                p.followers === null ? "" : `${fmtNum(p.followers)} followers`,
              ].filter(Boolean);
              return (
                <li key={p.platform} className="border-b border-line/70 last:border-0">
                  <Link href={inboundHref(whose, p.platform)} className="group flex items-center gap-3 px-5 py-3 hover:bg-cream/40">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <PlatformMark platform={p.platform} />
                        <span className="font-medium text-ink">{platformName(p.platform)}</span>
                        <span className="ml-auto text-[13px] font-semibold tabular-nums text-ink">{totalImpressions > 0 ? pctText(s) : ""}</span>
                      </span>
                      <ShareBar share={s} color={color(p.platform)} className="mt-1.5" />
                      <span className="mt-1.5 block text-[12.5px] text-muted">
                        {facts.join(" · ")}
                        {wow ? (
                          <span className={clsx("ml-1.5 font-medium whitespace-nowrap", wow.good ? "text-[#1d7a51]" : "text-bad")}>{wow.text}</span>
                        ) : null}
                      </span>
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-muted group-hover:text-ink" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Impressions per week" description="By platform. Each post counts in the week it went out, with its latest numbers." />
        <CardBody className="pt-1">
          <StackedWeekBars
            weeks={d.bars.weeks}
            series={d.trend}
            height={150}
            label="Impressions per week by platform, last 10 weeks"
            legendHref={(p) => inboundHref(whose, p)}
          />
        </CardBody>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Channel: one platform                                               */
/* ------------------------------------------------------------------ */

function OneChannel({
  d,
  channelName,
  whose,
  channel,
  who,
}: {
  d: InboundDashboard;
  channelName: string;
  whose: string;
  channel: string;
  who: (owner: string) => string;
}) {
  const totalImpressions = sumOf(d.accounts.map((a) => a.impressions));
  const hasFollowers = d.followersByWeek.some((v) => v !== null);
  return (
    <>
      <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader title="Impressions per week" description={`${channelName} posts, by the week they went out, with their latest numbers.`} />
          <CardBody className="pt-1">
            <WeekBars weeks={d.bars.weeks} values={d.bars.values} height={124} label={`${channelName} impressions per week, last 10 weeks`} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Followers" description="The latest count each week, from account screenshots, exports and the Instagram pull." />
          <CardBody className="pt-1">
            {hasFollowers ? (
              <FollowersLine weeks={d.bars.weeks} values={d.followersByWeek} height={124} label={`${channelName} followers per week, last 10 weeks`} />
            ) : (
              <p className="py-8 text-center text-[13.5px] text-muted">No follower numbers yet. Upload an account screenshot or export in the weekly review.</p>
            )}
          </CardBody>
        </Card>
      </div>

      {d.accounts.length > 1 ? (
        <Card className="mt-5 overflow-hidden">
          <CardHeader
            title={`${channelName} accounts`}
            description={whose === ALL ? "Last 30 days. Tap an account to see only its owner's numbers." : "Last 30 days."}
          />
          <ul className="border-t border-line/70">
            {d.accounts.map((a) => {
              const s = share(a.impressions, totalImpressions);
              const facts = [
                `${fmtNum(a.posts)} post${a.posts === 1 ? "" : "s"}`,
                a.impressions === null ? "no impressions yet" : `${fmtNum(a.impressions)} impressions`,
                a.engagement.den > 0 ? `${fmtPct(a.engagement.num, a.engagement.den)} engagement` : "",
                a.followers === null ? "" : `${fmtNum(a.followers)} followers`,
              ].filter(Boolean);
              const gain = followerDelta(a.newFollowers);
              const body = (
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium text-ink">{a.label}</span>
                    <span className="shrink-0 text-[12px] text-muted">{who(a.owner)}</span>
                    <span className="ml-auto text-[13px] font-semibold tabular-nums text-ink">{totalImpressions > 0 ? pctText(s) : ""}</span>
                  </span>
                  <ShareBar share={s} color={platformFill(channel)} className="mt-1.5" />
                  <span className="mt-1.5 block text-[12.5px] text-muted">
                    {facts.join(" · ")}
                    {gain ? (
                      <span className={clsx("ml-1.5 font-medium whitespace-nowrap", gain.good === null ? "text-muted" : gain.good ? "text-[#1d7a51]" : "text-bad")}>
                        {gain.text.replace("this week", "followers this week")}
                      </span>
                    ) : null}
                  </span>
                </span>
              );
              return (
                <li key={a.accountId} className="border-b border-line/70 last:border-0">
                  {whose === ALL ? (
                    <Link href={inboundHref(a.owner, channel)} className="group flex items-center gap-3 px-5 py-3 hover:bg-cream/40">
                      {body}
                      <ChevronRight size={16} className="shrink-0 text-muted group-hover:text-ink" aria-hidden />
                    </Link>
                  ) : (
                    <div className="flex items-center gap-3 px-5 py-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
