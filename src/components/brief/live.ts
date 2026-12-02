import { actorOf, teammates } from "@/lib/people";
import "server-only";
import { inArray, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { BriefContent } from "@/lib/brief-types";
import { founderKey } from "./keys";

/** A brief item's row in the founders/videos table (id null = not stored yet). `updatedAt` is when the row last changed. */
export type LiveStatus = { id: number | null; status: string; updatedAt?: Date | null; /** First name of whoever changed it last. */ by?: string };

/** When someone last acted on a row: its status moved, or it was edited after it was stored. Null if untouched. */
function changed(r: { status: string; createdAt: Date; updatedAt: Date }, untouched: string): Date | null {
  return r.status !== untouched || r.updatedAt.getTime() - r.createdAt.getTime() > 60_000 ? r.updatedAt : null;
}

/**
 * Current status of each founder and video in a brief, from the founders and
 * videos tables. Founders match on dedupe key (or the key rebuilt from the
 * row), videos on URL. Arrays line up with content.founders / content.videos.
 */
export async function liveStatusFor(content: BriefContent): Promise<{ founders: LiveStatus[]; videos: LiveStatus[] }> {
  const db = await getDb();
  const keys = content.founders.map((f) => founderKey(f));
  const names = content.founders.map((f) => f.name);
  const urls = content.videos.map((v) => v.url).filter(Boolean);

  const [founderRows, videoRows] = await Promise.all([
    keys.length
      ? db
          .select({
            id: schema.founders.id,
            status: schema.founders.status,
            updatedAt: schema.founders.updatedAt,
            updatedBy: schema.founders.updatedBy,
            createdAt: schema.founders.createdAt,
            dedupeKey: schema.founders.dedupeKey,
            linkedinUrl: schema.founders.linkedinUrl,
            name: schema.founders.name,
            company: schema.founders.company,
          })
          .from(schema.founders)
          .where(or(inArray(schema.founders.dedupeKey, keys), inArray(schema.founders.name, names)))
      : Promise.resolve([]),
    urls.length
      ? db
          .select({
            id: schema.videos.id,
            status: schema.videos.status,
            url: schema.videos.url,
            updatedAt: schema.videos.updatedAt,
            updatedBy: schema.videos.updatedBy,
            createdAt: schema.videos.createdAt,
          })
          .from(schema.videos)
          .where(inArray(schema.videos.url, urls))
      : Promise.resolve([]),
  ]);

  const team = founderRows.length || videoRows.length ? await teammates() : [];
  const by = (raw: string) => (raw ? actorOf(raw, team).name : undefined);
  const byKey = new Map<string, LiveStatus>();
  for (const r of founderRows) {
    const live = { id: r.id, status: r.status, updatedAt: changed(r, "suggested"), by: by(r.updatedBy) };
    byKey.set(founderKey(r), live);
    byKey.set(r.dedupeKey, live);
  }
  const byUrl = new Map(videoRows.map((r) => [r.url, { id: r.id, status: r.status, updatedAt: changed(r, "new"), by: by(r.updatedBy) }]));

  return {
    founders: content.founders.map((f, i) => byKey.get(keys[i]) ?? { id: null, status: "suggested" }),
    videos: content.videos.map((v) => byUrl.get(v.url) ?? { id: null, status: "new" }),
  };
}
