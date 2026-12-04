"use server";

/**
 * Content calendar actions: the ideas notepad, planning, "Mark as posted",
 * moving and deleting posts, and fixing a post's numbers by hand. Posting
 * itself stays manual: nothing here posts anywhere.
 *
 * Below them, the older one-screenshot-at-a-time flow (upload, let Claude read
 * the numbers, check and save). The calendar no longer uses it; it is kept for
 * the weekly upload.
 */
import { revalidatePath } from "next/cache";
import { and, eq, isNull, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { aiEnabled, estimateCostUsd } from "@/lib/ai";
import { aiBudget } from "@/lib/ai-budget";
import { accountForPosting, latestMetricsFor } from "@/lib/content-metrics";
import { istDateTime, isYmd, todayIST, toHhmm, toYmd } from "@/lib/dates";
import { fstr, toHref } from "@/lib/format";
import { COMPANY_OWNER, ownerKeyFor } from "@/lib/owners";
import { FORMATS, PLATFORM_LABEL, PLATFORMS, POST_TYPES, type Platform } from "@/lib/vocab";
import { extractAccountMetrics, extractPostMetrics, type VisionUsage } from "@/lib/vision";
import { NUMBER_FIELDS, POST_METRIC_FIELDS, type PostMetricKey } from "@/components/content/fields";
import type { ActionResult, UploadResult } from "@/components/content/types";
import { clampStr, deleteScreenshotIfUnused, hasAnyNumber, notANumber, parseAccountMetrics, parseId, parsePostMetrics, takenAt, upsertAccountSnapshot } from "./_lib/forms";

/* ------------------------------------------------------------------ */
/* Calendar                                                            */
/* ------------------------------------------------------------------ */

const HOOK_MAX = 2000;
/** New planned posts go at 10:00 IST; posted ones without a time at 12:00. Moving a post keeps its time. */
const PLANNED_TIME = "10:00";
const POSTED_TIME = "12:00";

type Patch = Partial<typeof schema.posts.$inferInsert>;

function fail(error: string): ActionResult {
  return { ok: false, error };
}

function revalidateContent() {
  revalidatePath("/content");
  revalidatePath("/inbound");
  revalidatePath("/"); // the home page lists today's planned posts
}

function toId(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isInteger(n) && n > 0 && n < 2_000_000_000 ? n : null;
}

function pickPlatform(v: string): Platform | null {
  return (PLATFORMS as readonly string[]).includes(v) ? (v as Platform) : null;
}

/** "me" → the signed-in person's owner key ("sam"), "company" → the company. */
function pickOwner(user: { name: string; email: string }, v: string): string | null {
  if (v === "me") return ownerKeyFor(user);
  if (v === "company") return COMPANY_OWNER;
  return null;
}

function oneOf(list: readonly string[], v: string): string {
  return list.includes(v) ? v : "";
}

/** The same instant if it is already on that IST day, else that day at the instant's time (or a default). */
function onDay(current: Date | null, day: string, fallbackTime: string): Date {
  if (current && toYmd(current) === day) return current;
  return istDateTime(day, toHhmm(current) || fallbackTime);
}

async function findPost(id: number | null) {
  if (!id) return undefined;
  try {
    const db = await getDb();
    return await db.query.posts.findFirst({ where: eq(schema.posts.id, id) });
  } catch (error) {
    console.error("findPost database error:", error);
    return undefined;
  }
}

/** Jot an idea down: no date, no account yet. */
export async function addIdea(text: string): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const hook = String(text ?? "").trim().slice(0, HOOK_MAX);
  if (!hook) return fail("Write the idea first.");
  try {
    const db = await getDb();
    await db.insert(schema.posts).values({ hook, status: "Idea", accountId: null, ownerUserId: user.id, createdBy: user.email });
    revalidateContent();
    return { ok: true };
  } catch (error) {
    console.error("addIdea database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/** Change an idea's (or any post's) text. */
export async function updateHook(id: number, text: string): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const hook = String(text ?? "").trim().slice(0, HOOK_MAX);
  if (!hook) return fail("The idea can't be empty. Delete it instead.");
  const postId = toId(id);
  if (!postId) return fail("That idea no longer exists.");
  try {
    const db = await getDb();
    const updated = await db.update(schema.posts).set({ hook, updatedBy: user.email }).where(eq(schema.posts.id, postId)).returning({ id: schema.posts.id });
    if (!updated[0]) return fail("That idea no longer exists.");
    revalidateContent();
    return { ok: true };
  } catch (error) {
    console.error("updateHook database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/** Delete an idea or a post, with its numbers and screenshots (screenshots can show private things). */
export async function deletePost(id: number): Promise<ActionResult> {
  await requirePermission("inbound.edit");
  const postId = toId(id);
  if (!postId) return { ok: true };
  try {
    const db = await getDb();
    await db.delete(schema.screenshots).where(eq(schema.screenshots.postId, postId));
    await db.delete(schema.posts).where(eq(schema.posts.id, postId));
    revalidateContent();
    return { ok: true };
  } catch (error) {
    console.error("deletePost database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/** "Plan a post": the hook, who posts it, where, and the day. */
export async function planPost(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const hook = clampStr(fd.get("hook"), HOOK_MAX);
  if (!hook) return fail("Write the idea or hook first.");
  const owner = pickOwner(user, fstr(fd.get("postAs")));
  const platform = pickPlatform(fstr(fd.get("platform")));
  if (!owner || !platform) return fail("Pick who posts it and where.");
  const day = fstr(fd.get("date"));
  if (!isYmd(day)) return fail("Pick a day.");
  const today = todayIST();
  const posted = fstr(fd.get("posted")) === "on" && day <= today;

  try {
    const account = await accountForPosting(owner, platform);
    const db = await getDb();
    await db.insert(schema.posts).values({
      accountId: account.id,
      hook,
      status: posted ? "Posted" : "Scheduled",
      scheduledFor: istDateTime(day, PLANNED_TIME),
      postedAt: posted ? (day === today ? new Date() : istDateTime(day, POSTED_TIME)) : null,
      ownerUserId: user.id,
      createdBy: user.email,
    });
    revalidateContent();
    return { ok: true };
  } catch (error) {
    console.error("planPost database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/** "Put on calendar" for an idea: the day, who posts it and where. */
export async function scheduleIdea(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const post = await findPost(parseId(fd.get("id")));
  if (!post) return fail("That idea no longer exists.");
  const owner = pickOwner(user, fstr(fd.get("postAs")));
  const platform = pickPlatform(fstr(fd.get("platform")));
  if (!owner || !platform) return fail("Pick who posts it and where.");
  const day = fstr(fd.get("date"));
  if (!isYmd(day)) return fail("Pick a day.");
  const account = await accountForPosting(owner, platform);
  try {
    const db = await getDb();
    await db
      .update(schema.posts)
      .set({
        accountId: account.id,
        scheduledFor: onDay(post.scheduledFor, day, PLANNED_TIME),
        status: post.status === "Idea" ? "Scheduled" : post.status,
        updatedBy: user.email,
      })
      .where(eq(schema.posts.id, post.id));
    revalidateContent();
    return { ok: true };
  } catch (error) {
    console.error("scheduleIdea database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/**
 * Save a post from its pop-up. `intent`: "save" (hook, day, link and the
 * "More" fields), "posted" (Mark as posted) or "unposted" (back to planned).
 */
export async function savePost(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const post = await findPost(parseId(fd.get("id")));
  if (!post) return fail("That post no longer exists.");
  const hook = clampStr(fd.get("hook"), HOOK_MAX);
  if (!hook) return fail("Write the idea or hook first.");
  const day = fstr(fd.get("date"));
  if (!isYmd(day)) return fail("Pick a day.");
  const intent = fstr(fd.get("intent"));
  const today = todayIST();
  const wasPosted = post.status === "Posted";
  const patch: Patch = { hook };

  if (fd.has("link")) {
    const raw = clampStr(fd.get("link"), 500);
    const link = toHref(raw);
    if (raw && !link) return fail("The link should be a web address, like https://www.linkedin.com/posts/…");
    patch.link = link;
  }

  const plannedTime = toHhmm(post.scheduledFor) || PLANNED_TIME;
  if (intent === "posted" && !wasPosted) {
    // Posted today (or early): now. Posted on an earlier day: that day, at the planned time.
    patch.status = "Posted";
    patch.postedAt = day >= today ? new Date() : istDateTime(day, plannedTime);
  } else if (intent === "unposted") {
    patch.status = "Scheduled";
    patch.postedAt = null;
    patch.scheduledFor = onDay(post.scheduledFor, day, PLANNED_TIME);
  } else if (wasPosted) {
    if (day > today) return fail("A posted post can't be on a future day.");
    patch.postedAt = onDay(post.postedAt ?? post.scheduledFor, day, POSTED_TIME);
  } else {
    patch.scheduledFor = onDay(post.scheduledFor, day, PLANNED_TIME);
    if (post.status === "Idea") patch.status = "Scheduled";
  }

  // "More": who posts it and where (only for your own or the company's posts), format, type, draft.
  if (fd.has("postAs") && fd.has("platform")) {
    const owner = pickOwner(user, fstr(fd.get("postAs")));
    const platform = pickPlatform(fstr(fd.get("platform")));
    const db = await getDb();
    const current = post.accountId ? await db.query.socialAccounts.findFirst({ where: eq(schema.socialAccounts.id, post.accountId) }) : undefined;
    const mayChange = !current || current.owner === ownerKeyFor(user) || current.owner === COMPANY_OWNER;
    if (owner && platform && mayChange && (current?.owner !== owner || current?.platform !== platform)) {
      patch.accountId = (await accountForPosting(owner, platform)).id;
    }
  }
  if (fd.has("format")) patch.format = oneOf(FORMATS, fstr(fd.get("format")));
  if (fd.has("postType")) patch.postType = oneOf(POST_TYPES, fstr(fd.get("postType")));
  if (fd.has("body")) patch.body = clampStr(fd.get("body"), 20_000);

  try {
    const db = await getDb();
    await db.update(schema.posts).set({ ...patch, updatedBy: user.email }).where(eq(schema.posts.id, post.id));
    revalidateContent();
    return { ok: true };
  } catch (error) {
    console.error("savePost database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/** Drag a post to another day: it keeps its time of day. */
export async function movePost(id: number, day: string): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const post = await findPost(toId(id));
  if (!post) return fail("That post no longer exists.");
  if (!isYmd(day)) return fail("Pick a day.");
  try {
    const db = await getDb();
    if (post.status === "Posted") {
      if (day > todayIST()) return fail("A posted post can't move to a future day.");
      await db
        .update(schema.posts)
        .set({ postedAt: onDay(post.postedAt ?? post.scheduledFor, day, POSTED_TIME), updatedBy: user.email })
        .where(eq(schema.posts.id, post.id));
    } else {
      await db
        .update(schema.posts)
        .set({ scheduledFor: onDay(post.scheduledFor, day, PLANNED_TIME), updatedBy: user.email, ...(post.status === "Idea" ? { status: "Scheduled" } : {}) })
        .where(eq(schema.posts.id, post.id));
    }
    revalidateContent();
    return { ok: true };
  } catch (error) {
    console.error("movePost database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/**
 * Fix a post's numbers by hand. Saves a new snapshot: the fields on the form
 * replace the latest ones (blank clears), every other field is kept.
 */
export async function savePostNumbers(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const post = await findPost(parseId(fd.get("postId")));
  if (!post) return fail("That post no longer exists.");
  const bad = notANumber(fd, NUMBER_FIELDS);
  if (bad) return fail(`${bad} should be a number, like 1240 or 1.2K.`);
  const latest = (await latestMetricsFor([post.id])).get(post.id);
  const typed = parsePostMetrics(fd);
  const values = {} as Record<PostMetricKey, number | null>;
  for (const f of POST_METRIC_FIELDS) values[f.key] = latest?.[f.key] ?? null;
  for (const f of NUMBER_FIELDS) if (fd.has(f.key)) values[f.key] = typed[f.key];
  if (!hasAnyNumber(values)) return fail("Type at least one number.");
  if (latest && POST_METRIC_FIELDS.every((f) => (latest[f.key] ?? null) === values[f.key])) return { ok: true, message: "No changes." };

  try {
    const db = await getDb();
    await db.insert(schema.postMetrics).values({
      postId: post.id,
      takenAt: new Date(),
      ...values,
      source: "manual",
      notes: "Fixed by hand",
      createdBy: user.email,
    });
    revalidateContent();
    return { ok: true, message: "Numbers saved." };
  } catch (error) {
    console.error("savePostNumbers database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/* ------------------------------------------------------------------ */
/* One screenshot at a time (kept for the weekly upload)               */
/* ------------------------------------------------------------------ */

const MAX_BYTES = 5 * 1024 * 1024;

/** Trust the file's bytes, not its claimed type. */
function sniffImage(buf: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

async function logClaudeUsage(usage: VisionUsage, by: string): Promise<void> {
  try {
    const db = await getDb();
    await db.insert(schema.toolUsage).values({
      date: todayIST(),
      tool: "anthropic",
      used: estimateCostUsd(usage.inputTokens, usage.outputTokens),
      notes: "Read numbers from a screenshot",
      createdBy: by,
    });
  } catch {
    // Usage logging must never break the upload.
  }
}

export async function uploadScreenshot(fd: FormData): Promise<UploadResult> {
  const user = await requirePermission("inbound.edit");
  const kind = fstr(fd.get("kind")) === "account" ? "account" : "post";
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Pick or paste an image first." };
  if (file.size > MAX_BYTES) return { ok: false, error: "That image is still over 5 MB after resizing. Try a smaller screenshot." };
  const data = Buffer.from(await file.arrayBuffer());
  const mime = sniffImage(data);
  if (!mime) return { ok: false, error: "That doesn't look like a JPG, PNG or WebP image." };

  try {
    const db = await getDb();
    let postId: number | null = null;
    let accountId: number | null = null;
    let hint: { platform?: string; hook?: string } = {};

    if (kind === "post") {
      postId = parseId(fd.get("postId"));
      const row = postId
        ? (
            await db
              .select({ post: schema.posts, account: schema.socialAccounts })
              .from(schema.posts)
              .leftJoin(schema.socialAccounts, eq(schema.socialAccounts.id, schema.posts.accountId))
              .where(eq(schema.posts.id, postId))
              .limit(1)
          )[0]
        : undefined;
      if (!row) return { ok: false, error: "That post no longer exists." };
      hint = { platform: row.account ? (PLATFORM_LABEL[row.account.platform] ?? row.account.platform) : undefined, hook: row.post.hook };
    } else {
      accountId = parseId(fd.get("accountId"));
      if (accountId) {
        const acc = await db.query.socialAccounts.findFirst({ where: eq(schema.socialAccounts.id, accountId) });
        if (!acc) accountId = null;
        else hint = { platform: PLATFORM_LABEL[acc.platform] ?? acc.platform };
      }
    }

    // Over this month's Claude budget → store the screenshot, type the numbers by hand.
    const ai = aiEnabled() && !(await aiBudget()).over;
    const [shot] = await db
      .insert(schema.screenshots)
      .values({
        filename: clampStr(file.name, 200),
        mime,
        bytes: data.length,
        data,
        kind,
        postId,
        accountId,
        extractionStatus: ai ? "none" : "skipped",
        uploadedBy: user.email,
      })
      .returning({ id: schema.screenshots.id });

    if (!ai) return { ok: true, screenshotId: shot.id, extraction: "skipped", values: {} };

    const res = kind === "post" ? await extractPostMetrics(data, mime, hint) : await extractAccountMetrics(data, mime, hint);
    if (!res.ok) {
      await db
        .update(schema.screenshots)
        .set({ extractionStatus: "failed", extractionError: res.error.slice(0, 500) })
        .where(eq(schema.screenshots.id, shot.id));
      return { ok: true, screenshotId: shot.id, extraction: "failed", error: res.error, values: {} };
    }
    await logClaudeUsage(res.usage, user.email);
    const { platform, notes, ...values } = res.value;
    await db
      .update(schema.screenshots)
      .set({ extracted: res.value as Record<string, unknown>, extractionStatus: "done", extractionError: null })
      .where(eq(schema.screenshots.id, shot.id));
    return { ok: true, screenshotId: shot.id, extraction: "done", values, platform, notes };
  } catch (error) {
    console.error("uploadScreenshot database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/** Save the checked numbers from a post screenshot as a new snapshot. */
export async function saveScreenshotPostMetrics(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const screenshotId = parseId(fd.get("screenshotId"));
  const postId = parseId(fd.get("postId"));
  if (!screenshotId || !postId) return { ok: false, error: "Something went missing. Upload the screenshot again." };
  try {
    const db = await getDb();
    const shot = await db.query.screenshots.findFirst({
      columns: { id: true, kind: true, postId: true },
      where: and(eq(schema.screenshots.id, screenshotId), eq(schema.screenshots.kind, "post"), or(eq(schema.screenshots.postId, postId), isNull(schema.screenshots.postId))),
    });
    if (!shot) return { ok: false, error: "That screenshot doesn't belong to this post." };
    const post = await db.query.posts.findFirst({ columns: { id: true }, where: eq(schema.posts.id, postId) });
    if (!post) return { ok: false, error: "That post no longer exists." };

    const values = parsePostMetrics(fd);
    if (!hasAnyNumber(values)) return { ok: false, error: "Type at least one number before saving." };
    await db.insert(schema.postMetrics).values({
      postId,
      takenAt: takenAt(fd),
      ...values,
      source: "screenshot",
      screenshotId,
      notes: clampStr(fd.get("notes"), 500),
      createdBy: user.email,
    });
    if (!shot.postId) await db.update(schema.screenshots).set({ postId }).where(eq(schema.screenshots.id, screenshotId));
    revalidateContent();
    return { ok: true, message: "Numbers saved." };
  } catch (error) {
    console.error("saveScreenshotPostMetrics database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/** Save the checked numbers from an account screenshot into that account's week. */
export async function saveScreenshotAccountSnapshot(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const screenshotId = parseId(fd.get("screenshotId"));
  const accountId = parseId(fd.get("accountId"));
  const week = fstr(fd.get("weekStarting"));
  if (!screenshotId) return { ok: false, error: "Something went missing. Upload the screenshot again." };
  if (!accountId) return { ok: false, error: "Pick the account these numbers are for." };
  if (!isYmd(week)) return { ok: false, error: "Pick the week these numbers are for." };
  try {
    const db = await getDb();
    const [shot, account] = await Promise.all([
      db.query.screenshots.findFirst({
        columns: { id: true },
        where: and(eq(schema.screenshots.id, screenshotId), eq(schema.screenshots.kind, "account")),
      }),
      db.query.socialAccounts.findFirst({ columns: { id: true }, where: eq(schema.socialAccounts.id, accountId) }),
    ]);
    if (!shot) return { ok: false, error: "That screenshot is missing. Upload it again." };
    if (!account) return { ok: false, error: "That account no longer exists." };

    const values = parseAccountMetrics(fd);
    if (!hasAnyNumber(values)) return { ok: false, error: "Type at least one number before saving." };
    await upsertAccountSnapshot({
      accountId,
      week,
      values,
      source: "screenshot",
      screenshotId,
      notes: clampStr(fd.get("notes"), 500),
      by: user.email,
    });
    await db.update(schema.screenshots).set({ accountId }).where(eq(schema.screenshots.id, screenshotId));
    revalidatePath("/inbound");
    return { ok: true, message: "Weekly numbers saved." };
  } catch (error) {
    console.error("saveScreenshotAccountSnapshot database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/** Throw away an uploaded screenshot that wasn't used (wrong image, private info on screen). */
export async function discardScreenshot(fd: FormData): Promise<ActionResult> {
  await requirePermission("inbound.edit");
  const id = parseId(fd.get("screenshotId"));
  if (!id) return { ok: true };
  try {
    const db = await getDb();
    await deleteScreenshotIfUnused(id);
    const still = await db.query.screenshots.findFirst({ columns: { id: true }, where: eq(schema.screenshots.id, id) });
    return still ? { ok: false, error: "Numbers were already saved from this screenshot, so it stays." } : { ok: true };
  } catch (error) {
    console.error("discardScreenshot database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}
