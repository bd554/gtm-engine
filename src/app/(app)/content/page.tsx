import { ContentPlanner } from "@/components/content/planner";
import { NUMBER_FIELDS } from "@/components/content/fields";
import type { CalPost, IdeaItem, PostAs } from "@/components/content/types";
import { business } from "@/config/business";
import { can, requirePermission } from "@/lib/auth";
import { addedBy, calendarPosts, listIdeas, postMoment, teamNames, type IdeaRow, type PostRow, type TeamNames } from "@/lib/content-metrics";
import { addDays, daysBetween, fmtAgo, fmtDate, fmtTime, istDayStart, parseYmd, todayIST, toYmd, weekStart } from "@/lib/dates";
import { COMPANY_OWNER, ownerKeyFor, ownerLabel } from "@/lib/owners";

export const metadata = { title: "Content calendar" };

const monthFmt = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

function one(v: string | string[] | undefined): string {
  return typeof v === "string" ? v.trim() : "";
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Whose post it is ("Sam", the company name, "Priya"), and whether the viewer may change who posts it. */
function whoFor(owner: string | undefined, me: string): { who: string; postAs: PostAs | "" } {
  if (!owner) return { who: "No account", postAs: "me" };
  if (owner === me) return { who: ownerLabel(owner), postAs: "me" };
  if (owner === COMPANY_OWNER) return { who: business.company.name, postAs: "company" };
  return { who: ownerLabel(owner), postAs: "" };
}

/** "Priya", "you", or "" when nobody is on record. */
function byLine(p: PostRow["post"], names: TeamNames, myId: number): string {
  const a = addedBy(p, names);
  return a.userId === myId || (a.name && a.name === names.byId.get(myId)) ? "you" : a.name;
}

/** "2 h ago by Priya" when the post was changed after it was added, else "". */
function changedAgo(p: PostRow["post"], names: TeamNames, myEmail: string): string {
  if (p.updatedAt.getTime() - p.createdAt.getTime() <= 60_000) return "";
  const email = p.updatedBy.trim().toLowerCase();
  const by = !email ? "" : email === myEmail.toLowerCase() ? "you" : (names.byEmail.get(email) ?? "");
  return by ? `${fmtAgo(p.updatedAt)} by ${by}` : fmtAgo(p.updatedAt);
}

function toCalPost(r: PostRow, me: string, names: TeamNames, myId: number, myEmail: string): CalPost {
  const m = postMoment(r.post);
  const { who, postAs } = whoFor(r.account?.owner, me);
  const numbers = r.metric ? Object.fromEntries(NUMBER_FIELDS.map((f) => [f.key, r.metric?.[f.key] ?? null])) : null;
  return {
    id: r.post.id,
    hook: r.post.hook,
    body: r.post.body,
    postType: r.post.postType,
    format: r.post.format,
    link: r.post.link,
    day: m ? toYmd(m) : "",
    time: fmtTime(m),
    state: r.post.status === "Posted" ? "posted" : "planned",
    platform: r.account?.platform ?? "",
    who,
    postAs,
    addedBy: byLine(r.post, names, myId),
    addedOn: fmtDate(r.post.createdAt),
    changed: changedAgo(r.post, names, myEmail),
    numbers,
    numbersAt: r.metric ? fmtDate(r.metric.takenAt) : "",
    screenshotId: r.metric?.screenshotId ?? null,
  };
}

export default async function ContentCalendarPage({ searchParams }: PageProps<"/content">) {
  const user = await requirePermission("inbound.view");
  const canEdit = can(user, "inbound.edit");
  const sp = await searchParams;
  const today = todayIST();
  const me = ownerKeyFor(user);

  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(one(sp.month)) ? one(sp.month) : today.slice(0, 7);
  const postParam = Number(one(sp.post));
  const openPostId = Number.isInteger(postParam) && postParam > 0 ? postParam : null;

  const monthStart = `${month}-01`;
  const nextMonthStart = `${shiftMonth(month, 1)}-01`;
  const gridStart = weekStart(monthStart);
  const gridEnd = addDays(weekStart(addDays(nextMonthStart, -1)), 7); // exclusive
  const days = Array.from({ length: daysBetween(gridStart, gridEnd) }, (_, i) => addDays(gridStart, i));

  let rows: PostRow[] = [];
  let ideaRows: IdeaRow[] = [];
  let names: TeamNames = { byId: new Map(), byEmail: new Map() };

  try {
    const [calRows, ideas, teamNamesResult] = await Promise.all([calendarPosts(istDayStart(gridStart), istDayStart(gridEnd)), listIdeas(), teamNames()]);
    rows = calRows;
    ideaRows = ideas;
    names = teamNamesResult;
  } catch (error) {
    console.error("ContentCalendarPage database error:", error);
  }

  const posts = rows.map((r) => toCalPost(r, me, names, user.id, user.email)).filter((p) => p.day);
  const ideas: IdeaItem[] = ideaRows.map(({ post, account }) => {
    const { postAs } = whoFor(account?.owner, me);
    return {
      id: post.id,
      text: post.hook,
      added: fmtDate(post.createdAt),
      by: byLine(post, names, user.id),
      postAs: account ? postAs : "",
      platform: account?.platform ?? "",
    };
  });

  const href = (m: string) => `/content?month=${m}`;

  return (
    <ContentPlanner
      month={month}
      monthLabel={monthFmt.format(parseYmd(monthStart))}
      days={days}
      today={today}
      prevHref={href(shiftMonth(month, -1))}
      nextHref={href(shiftMonth(month, 1))}
      todayHref="/content"
      baseHref={href(month)}
      posts={posts}
      ideas={ideas}
      canEdit={canEdit}
      openPostId={openPostId}
    />
  );
}
