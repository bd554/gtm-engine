/**
 * The weekly Instagram pull, run on Sunday evening before the 11 pm weekly
 * review, so the review starts with these numbers in place and only LinkedIn
 * needs screenshots. X is not pulled.
 *
 * For each account it finds each post on the content calendar by its link (or
 * adds it as Posted), saves the post's numbers as a new snapshot (source
 * "api"), and saves the account's followers for the week. Nothing is posted.
 */
import "server-only";
import { and, eq, ilike, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { SocialAccount } from "@/db/schema";
import { todayIST, weekStart } from "./dates";
import { instagramHandles, pullInstagram, type IgMedia } from "./sources/instagram";

export type SocialPullResult = {
  platform: "instagram";
  handle: string;
  ok: boolean;
  posts?: number;
  added?: number;
  followers?: number | null;
  /** How many of the posts came back with reach and views (insights). */
  insights?: string;
  /** All posts on the account and the newest one's date (YYYY-MM-DD). */
  totalPosts?: number | null;
  latestPost?: string | null;
  note?: string;
};

const ACTOR = "api";

async function accountByHandle(platform: string, handle: string): Promise<SocialAccount | undefined> {
  const db = await getDb();
  const h = handle.replace(/^@/, "").toLowerCase();
  return db.query.socialAccounts.findFirst({
    where: and(eq(schema.socialAccounts.platform, platform), sql`lower(replace(${schema.socialAccounts.handle}, '@', '')) = ${h}`),
  });
}

/** The part of a post link that identifies it: an Instagram shortcode. */
function linkKey(url: string): string {
  return url.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([^/?#]+)/i)?.[1] ?? "";
}

async function findOrAddPost(account: SocialAccount, p: { link: string; text: string; postedAt: Date; format: string }): Promise<{ id: number; added: boolean }> {
  const db = await getDb();
  const key = linkKey(p.link);
  if (key) {
    const found = await db.query.posts.findFirst({
      where: and(eq(schema.posts.accountId, account.id), ilike(schema.posts.link, `%${key.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)),
      columns: { id: true, status: true, postedAt: true },
    });
    if (found) {
      if (found.status !== "Posted" || !found.postedAt) {
        await db.update(schema.posts).set({ status: "Posted", postedAt: found.postedAt ?? p.postedAt, updatedBy: ACTOR }).where(eq(schema.posts.id, found.id));
      }
      return { id: found.id, added: false };
    }
  }
  const firstLine = p.text.split("\n").find((l) => l.trim())?.trim() ?? "";
  const [row] = await db
    .insert(schema.posts)
    .values({
      accountId: account.id,
      hook: (firstLine || `${account.label} post`).slice(0, 200),
      body: p.text.slice(0, 5000),
      status: "Posted",
      format: p.format,
      postedAt: p.postedAt,
      link: p.link,
      notes: "Added by the weekly pull.",
      createdBy: ACTOR,
      updatedBy: ACTOR,
    })
    .returning({ id: schema.posts.id });
  return { id: row.id, added: true };
}

async function saveWeek(account: SocialAccount, followers: number | null, profileViews: number | null, note: string): Promise<void> {
  const db = await getDb();
  const week = weekStart(todayIST());
  const existing = await db.query.accountSnapshots.findFirst({
    where: and(eq(schema.accountSnapshots.accountId, account.id), eq(schema.accountSnapshots.weekStarting, week), eq(schema.accountSnapshots.source, "api")),
    columns: { id: true },
  });
  const values = { followers, profileViews, notes: note.slice(0, 400) };
  if (existing) await db.update(schema.accountSnapshots).set(values).where(eq(schema.accountSnapshots.id, existing.id));
  else await db.insert(schema.accountSnapshots).values({ accountId: account.id, weekStarting: week, source: "api", createdBy: ACTOR, ...values });
}

function igFormat(m: IgMedia): string {
  if (m.productType === "REELS") return "Reel";
  if (m.mediaType === "CAROUSEL_ALBUM") return "Carousel";
  if (m.mediaType === "VIDEO") return "Video";
  return "Image";
}

async function saveInstagram(): Promise<SocialPullResult[]> {
  const out: SocialPullResult[] = [];
  const db = await getDb();
  for (const [handle, token] of instagramHandles()) {
    try {
      const pull = await pullInstagram(handle, token);
      const account = (await accountByHandle("instagram", pull.username)) ?? (await accountByHandle("instagram", handle));
      if (!account) {
        out.push({ platform: "instagram", handle, ok: false, note: `No Instagram account with the handle "${pull.username}" on the content calendar. Add it to the accounts first.` });
        continue;
      }
      let added = 0;
      for (const m of pull.media) {
        const post = await findOrAddPost(account, { link: m.permalink, text: m.caption, postedAt: m.postedAt, format: igFormat(m) });
        if (post.added) added += 1;
        await db.insert(schema.postMetrics).values({
          postId: post.id,
          impressions: m.views,
          reach: m.reach,
          reactions: m.likes,
          comments: m.comments,
          shares: m.shares,
          saves: m.saves,
          source: "api",
          notes: "Instagram API (views, reach, likes, comments, shares, saves).",
          createdBy: ACTOR,
        });
      }
      await saveWeek(account, pull.followers, pull.profileViews, "Instagram API: followers now, profile views over the last 7 days.");
      const n = pull.media.length;
      const insights = `reach on ${pull.media.filter((m) => m.reach != null).length} of ${n} posts, views on ${pull.media.filter((m) => m.views != null).length} of ${n}`;
      out.push({
        platform: "instagram",
        handle,
        ok: true,
        posts: n,
        added,
        followers: pull.followers,
        insights,
        totalPosts: pull.totalPosts,
        latestPost: pull.latestPostAt ? pull.latestPostAt.toISOString().slice(0, 10) : null,
      });
    } catch (err) {
      out.push({ platform: "instagram", handle, ok: false, note: err instanceof Error ? err.message.slice(0, 700) : "failed" });
    }
  }
  return out;
}

/** Run the pull. Accounts without a token are skipped (an empty list means nothing is connected yet). */
export async function runSocialPull(): Promise<SocialPullResult[]> {
  return saveInstagram();
}
