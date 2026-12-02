import Link from "next/link";
import clsx from "clsx";
import type { ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Clock, Lightbulb, Mail, PlayCircle } from "lucide-react";
import { Badge, Card, CardBody, CardHeader, EmptyState, ExtLink, SectionTitle, ShowMore, buttonClass } from "@/components/ui";
import type { BriefContent } from "@/lib/brief-types";
import { fmtAgo, fmtDate, isYmd } from "@/lib/dates";
import { fmtNum } from "@/lib/format";
import { PersonRow } from "./person-row";
import { safeHref, youtubeThumb } from "./keys";
import type { LiveStatus } from "./live";
import { VideoStatusButtons } from "./status-buttons";
import { RichText } from "./text";

type News = BriefContent["news"]["entrepreneurial"][number];

/** The reading column the brief sits in (Today and a day's brief): left-aligned, not centred. */
export const BRIEF_COLUMN = "max-w-[920px]";

/**
 * The day's headline: the single most important thing, so it's the one sticker
 * card on the page. `meta` is the small "Arrived 7:34 am" line.
 */
export function BriefTop({ headline, summary, meta }: { headline: string; summary?: string; meta?: ReactNode }) {
  return (
    <Card sticker className="px-5 py-4 sm:py-5">
      <p className="font-display text-[21px] leading-[1.25] font-semibold tracking-[-0.015em] text-ink sm:text-[24px]">{headline || "Your brief is in."}</p>
      {summary ? <p className="mt-2 text-[14.5px] leading-relaxed text-ink-2">{summary}</p> : null}
      {meta ? <p className="mt-2.5 text-[12.5px] text-muted">{meta}</p> : null}
    </Card>
  );
}

/**
 * The daily brief, section by section (Today and /brief/[date]): to-dos first,
 * then inbox and leads, people to connect with, the lesson, videos and news.
 * Pass `live` (from liveStatusFor) so each person's and video's buttons show
 * their current status.
 */
export function BriefView({
  content,
  date,
  today,
  live,
}: {
  content: BriefContent;
  /** The brief's IST date */
  date: string;
  /** Today's IST date (for "due today" / "overdue") */
  today: string;
  live?: { founders: LiveStatus[]; videos: LiveStatus[] };
}) {
  const c = content;
  const hasNews = c.news.entrepreneurial.length > 0 || c.news.domain.length > 0;
  const empty =
    !c.doToday.length &&
    !c.actionItems.length &&
    !c.topEmails.length &&
    !c.leads &&
    !c.lesson &&
    !c.founders.length &&
    !c.videos.length &&
    !hasNews &&
    !c.skipped.length;

  if (empty) {
    return (
      <Card>
        <EmptyState title="This brief is empty">Claude saved a brief for this day, but every section came back empty.</EmptyState>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {c.doToday.length || c.actionItems.length ? (
        <div className={clsx("grid gap-5", c.doToday.length && c.actionItems.length && "md:grid-cols-2")}>
          {c.doToday.length ? <DoToday items={c.doToday} /> : null}
          {c.actionItems.length ? <ActionItems items={c.actionItems} today={today} /> : null}
        </div>
      ) : null}

      {c.topEmails.length || c.leads ? (
        <div className={clsx("grid gap-5", c.topEmails.length && c.leads && "md:grid-cols-2")}>
          {c.topEmails.length ? <TopEmails items={c.topEmails} /> : null}
          {c.leads ? <LeadsSummary leads={c.leads} /> : null}
        </div>
      ) : null}

      {c.founders.length ? <People founders={c.founders} date={date} live={live?.founders} /> : null}

      {c.lesson ? <LessonCard lesson={c.lesson} /> : null}

      {c.videos.length ? <Videos videos={c.videos} date={date} live={live?.videos} /> : null}

      {hasNews ? (
        <section>
          <SectionTitle>News</SectionTitle>
          <div className="grid gap-5 md:grid-cols-2">
            <NewsColumn title="Startups and business" items={c.news.entrepreneurial} />
            <NewsColumn title="Our space" items={c.news.domain} />
          </div>
        </section>
      ) : null}

      {c.skipped.length ? (
        <details className="rounded-[14px] border border-dashed border-line px-5 py-3 text-[13.5px] text-muted">
          <summary className="cursor-pointer font-medium text-ink-2">
            {c.skipped.length} {c.skipped.length === 1 ? "step" : "steps"} skipped this morning
          </summary>
          <ul className="mt-2 space-y-1">
            {c.skipped.map((s, i) => (
              <li key={i} className="flex gap-2">
                <span aria-hidden>–</span>
                <span>{s}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function count(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** Rows inside a card, divided by thin lines (divs, so ShowMore's button fits in). */
function Rows({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-line/70 border-t border-line/70">{children}</div>;
}

function DoToday({ items }: { items: string[] }) {
  return (
    <Card>
      <CardHeader title="Do today" description={count(items.length, "thing")} />
      <Rows>
        <ShowMore initial={6}>
          {items.map((t, i) => (
            <div key={i} className="flex gap-3 px-5 py-2.5 text-[14.5px] leading-snug text-ink">
              {/* A number, not a checkbox: these aren't ticked off here. */}
              <span aria-hidden className="mt-px inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-cream-deep px-1 text-[11.5px] font-semibold tabular-nums text-ink-2">
                {i + 1}
              </span>
              <span>{t}</span>
            </div>
          ))}
        </ShowMore>
      </Rows>
    </Card>
  );
}

function DueLabel({ due, today }: { due: string; today: string }) {
  if (!isYmd(due)) return due ? <span>Due {due}</span> : null;
  if (due < today) return <Badge tone="bad">Overdue · {fmtDate(due)}</Badge>;
  if (due === today) return <Badge tone="warn">Due today</Badge>;
  return <span>Due {fmtDate(due)}</span>;
}

function ActionItems({ items, today }: { items: BriefContent["actionItems"]; today: string }) {
  const order = { high: 0, normal: 1, low: 2 } as const;
  const sorted = [...items].sort((a, b) => order[a.priority] - order[b.priority]);
  const high = items.filter((a) => a.priority === "high").length;
  return (
    <Card>
      <CardHeader title="Action items" description={high ? `${count(items.length, "item")}, ${high} urgent` : count(items.length, "item")} />
      <Rows>
        <ShowMore initial={6}>
          {sorted.map((a, i) => {
            const href = safeHref(a.link);
            return (
              <div key={i} className="px-5 py-2.5">
                <div className="flex items-start gap-2.5">
                  {a.priority === "high" ? (
                    <Badge tone="bad" className="mt-px">
                      Urgent
                    </Badge>
                  ) : null}
                  <p className={clsx("min-w-0 flex-1 text-[14.5px] leading-snug", a.priority === "low" ? "text-ink-2" : "text-ink")}>{a.text}</p>
                </div>
                {a.from || a.due ? (
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
                    {a.from ? <span>{a.from}</span> : null}
                    {a.due ? <DueLabel due={a.due} today={today} /> : null}
                  </div>
                ) : null}
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "sm", "mt-2")}>
                    Open <ArrowUpRight size={14} aria-hidden />
                  </a>
                ) : null}
              </div>
            );
          })}
        </ShowMore>
      </Rows>
    </Card>
  );
}

function TopEmails({ items }: { items: BriefContent["topEmails"] }) {
  const needReply = items.filter((e) => e.needsReply).length;
  return (
    <Card>
      <CardHeader
        title="Top emails"
        description={needReply ? `${count(items.length, "email")}, ${needReply} need${needReply === 1 ? "s" : ""} a reply` : count(items.length, "email")}
      />
      <Rows>
        <ShowMore initial={4}>
          {items.map((e, i) => {
            const href = safeHref(e.link);
            return (
              <div key={i} className="px-5 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[14px] font-semibold text-ink">{e.from}</p>
                  {e.needsReply ? <Badge tone="brand">Needs a reply</Badge> : null}
                </div>
                <p className="mt-0.5 text-[14px] text-ink-2">{e.subject}</p>
                {e.why ? <p className="mt-0.5 text-[13px] text-muted">{e.why}</p> : null}
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "sm", "mt-2")}>
                    <Mail size={14} aria-hidden /> Open in Gmail
                  </a>
                ) : null}
              </div>
            );
          })}
        </ShowMore>
      </Rows>
    </Card>
  );
}

function LeadsSummary({ leads }: { leads: NonNullable<BriefContent["leads"]> }) {
  const nums = [
    { label: "Leads added", value: leads.clientsAdded },
    { label: "Emails drafted", value: leads.emailsDrafted },
    { label: "Follow-ups due", value: leads.followUpsDue },
    { label: "Public replies", value: leads.publicReplies },
    { label: "Crustdata credits", value: leads.crustdataCreditsUsed },
  ];
  return (
    <Card>
      <CardHeader title="Lead run" description="What the daily lead run did" />
      <CardBody>
        <dl className="grid grid-cols-3 gap-x-4 gap-y-3">
          {nums.map((n) => (
            <div key={n.label} className="min-w-0">
              <dd className="font-display text-[24px] font-semibold leading-none tabular-nums text-ink">{fmtNum(n.value)}</dd>
              <dt className="mt-1 text-[12px] text-muted">{n.label}</dt>
            </div>
          ))}
        </dl>
        {leads.notes ? <p className="mt-4 whitespace-pre-line border-t border-line/70 pt-3 text-[13.5px] leading-relaxed text-ink-2">{leads.notes}</p> : null}
      </CardBody>
    </Card>
  );
}

function People({ founders, date, live }: { founders: BriefContent["founders"]; date: string; live?: LiveStatus[] }) {
  return (
    <section>
      <SectionTitle
        actions={
          <Link href="/networking" className={buttonClass("outline", "sm")}>
            Everyone in Networking <ArrowRight size={14} aria-hidden />
          </Link>
        }
      >
        People to connect with
      </SectionTitle>
      <Card>
        <p className="px-5 pt-3 pb-2 text-[13px] text-muted">Send the request yourself on LinkedIn, then mark it here. Nothing on LinkedIn is automated.</p>
        <Rows>
          {founders.map((f, i) => {
            const st = live?.[i];
            return (
              <PersonRow
                key={i}
                person={f}
                status={st?.status ?? "suggested"}
                item={{ id: st?.id ?? null, date, index: i }}
                meta={st?.updatedAt ? `Updated ${fmtAgo(st.updatedAt)}${st.by ? ` by ${st.by}` : ""}` : undefined}
              />
            );
          })}
        </Rows>
      </Card>
    </section>
  );
}

function LessonCard({ lesson }: { lesson: NonNullable<BriefContent["lesson"]> }) {
  const sources = lesson.sources.filter((s) => safeHref(s.url));
  return (
    <Card>
      <div className="px-5 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[13px] font-medium text-muted">Lesson of the day</p>
          <Badge tone="brand">{lesson.kind === "product" ? "Product" : "Marketing"}</Badge>
        </div>
        <h2 className="mt-1.5 font-display text-[20px] font-semibold leading-tight tracking-[-0.015em] text-ink">{lesson.title}</h2>
      </div>
      <div className="px-5 pt-3 pb-5">
        <RichText text={lesson.body} />
        {lesson.tryThis ? (
          <div className="mt-4 rounded-[12px] bg-brand-soft px-4 py-3">
            <p className="flex items-center gap-1.5 text-[13px] font-semibold text-brand">
              <Lightbulb size={14} aria-hidden /> Try this
            </p>
            <p className="mt-1 text-[14.5px] leading-relaxed text-ink">{lesson.tryThis}</p>
          </div>
        ) : null}
        {sources.length ? (
          <p className="mt-4 text-[13px] text-muted">
            <span className="font-medium">Sources: </span>
            {sources.map((s, i) => (
              <span key={i}>
                {i ? " · " : ""}
                <ExtLink href={safeHref(s.url)}>{s.title || "Link"}</ExtLink>
              </span>
            ))}
          </p>
        ) : null}
      </div>
    </Card>
  );
}

function Videos({ videos, date, live }: { videos: BriefContent["videos"]; date: string; live?: LiveStatus[] }) {
  return (
    <section>
      <SectionTitle>Worth watching</SectionTitle>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {videos.map((v, i) => {
          const href = safeHref(v.url);
          const thumb = youtubeThumb(v.url);
          const st = live?.[i];
          return (
            <Card key={i} className="flex flex-col overflow-hidden">
              {thumb ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className="block border-b border-line bg-cream-deep">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={thumb} alt="" loading="lazy" className="aspect-video w-full object-cover" />
                </a>
              ) : null}
              <div className="flex flex-1 flex-col px-5 pt-4 pb-5">
                <div className="flex items-start gap-2">
                  {!thumb ? <PlayCircle size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden /> : null}
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="py-1.5 text-[14.5px] font-semibold leading-snug text-ink hover:text-brand-text">
                      {v.title}
                    </a>
                  ) : (
                    <p className="text-[14.5px] font-semibold leading-snug text-ink">{v.title}</p>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-muted">
                  {v.channel ? <span>{v.channel}</span> : null}
                  {v.durationMin ? (
                    <span className="inline-flex items-center gap-1">
                      <Clock size={12} aria-hidden /> {v.durationMin} min
                    </span>
                  ) : null}
                  {v.topic ? <Badge tone="idle">{v.topic}</Badge> : null}
                </div>
                {v.why ? <p className="mt-2 line-clamp-3 text-[13.5px] leading-relaxed text-ink-2">{v.why}</p> : null}
                {href ? (
                  <div className="mt-auto pt-3">
                    {/* The buttons stay on the card's bottom edge, level across the row of cards. */}
                    {st?.updatedAt ? (
                      <p className="mb-1.5 text-[12px] text-muted">
                        Updated {fmtAgo(st.updatedAt)}
                        {st.by ? ` by ${st.by}` : ""}
                      </p>
                    ) : null}
                    <VideoStatusButtons item={{ id: st?.id ?? null, date, index: i }} status={st?.status ?? "new"} />
                  </div>
                ) : null}
              </div>
            </Card>
          );
        })}
      </div>
    </section>
  );
}

function NewsColumn({ title, items }: { title: string; items: News[] }) {
  return (
    <Card>
      <CardHeader title={title} />
      {items.length ? (
        <Rows>
          <ShowMore initial={3}>
            {items.map((n, i) => {
              const href = safeHref(n.url);
              return (
                <div key={i} className="px-5 py-2.5">
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="text-[14.5px] font-semibold leading-snug text-ink hover:text-brand-text">
                      {n.title}
                    </a>
                  ) : (
                    <p className="text-[14.5px] font-semibold leading-snug text-ink">{n.title}</p>
                  )}
                  {n.source ? <p className="mt-0.5 text-[12px] font-medium text-muted">{n.source}</p> : null}
                  {n.summary ? <p className="mt-1 whitespace-pre-line text-[13.5px] leading-relaxed text-ink-2">{n.summary}</p> : null}
                </div>
              );
            })}
          </ShowMore>
        </Rows>
      ) : (
        <CardBody>
          <p className="text-[13.5px] text-muted">Nothing here today.</p>
        </CardBody>
      )}
    </Card>
  );
}
