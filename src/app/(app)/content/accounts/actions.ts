"use server";

/**
 * Accounts page actions. You only add and change your own accounts and
 * the company's, never a teammate's.
 */
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import { fstr, toHref } from "@/lib/format";
import { COMPANY_OWNER, ownerKeyFor, ownerLabel, PLATFORM_SHORT } from "@/lib/owners";
import { PLATFORMS } from "@/lib/vocab";
import type { ActionResult } from "@/components/content/types";
import { clampStr, parseId } from "../_lib/forms";

const BAD_URL = "The profile link should be a web address, like https://www.instagram.com/yourcompany/";

function cleanHandle(v: FormDataEntryValue | null): string {
  return clampStr(v, 80).replace(/^@+/, "");
}

/** "" when blank, null when it isn't a web address. */
function cleanUrl(v: FormDataEntryValue | null): string | null {
  const raw = clampStr(v, 300);
  if (!raw) return "";
  return toHref(raw) || null;
}

function revalidateAll() {
  revalidatePath("/content/accounts");
  revalidatePath("/content");
  revalidatePath("/inbound");
}

/** "Add account": the platform and whose (you or the company); label, handle and link are optional. */
export async function addAccount(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const platform = fstr(fd.get("platform"));
  const whose = fstr(fd.get("postAs"));
  const owner = whose === "me" ? ownerKeyFor(user) : whose === "company" ? COMPANY_OWNER : "";
  if (!(PLATFORMS as readonly string[]).includes(platform) || !owner) return { ok: false, error: "Pick the platform and whose account it is." };
  const url = cleanUrl(fd.get("url"));
  if (url === null) return { ok: false, error: BAD_URL };
  const name = `${ownerLabel(owner)} on ${PLATFORM_SHORT[platform] ?? platform}`;

  try {
    const db = await getDb();
    const existing = await db.query.socialAccounts.findFirst({
      where: and(eq(schema.socialAccounts.owner, owner), eq(schema.socialAccounts.platform, platform)),
    });
    if (existing) return { ok: false, error: `${name} is already on the list. Use Edit on it instead.` };
    const [{ maxSort }] = await db.select({ maxSort: sql<number>`coalesce(max(${schema.socialAccounts.sortOrder}), 0)::int` }).from(schema.socialAccounts);
    await db.insert(schema.socialAccounts).values({
      platform,
      owner,
      label: clampStr(fd.get("label"), 80) || name,
      handle: cleanHandle(fd.get("handle")),
      url,
      active: true,
      sortOrder: maxSort + 1,
    });
    revalidateAll();
    return { ok: true, message: `${name} added.` };
  } catch (error) {
    console.error("addAccount database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}

/** "Edit" on an account: its name, handle, profile link and whether we still use it. */
export async function updateAccount(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const id = parseId(fd.get("id"));
  const label = clampStr(fd.get("label"), 80);
  const url = cleanUrl(fd.get("url"));
  if (!id) return { ok: false, error: "That account no longer exists." };
  if (!label) return { ok: false, error: "Give the account a name." };
  if (url === null) return { ok: false, error: BAD_URL };
  try {
    const db = await getDb();
    const account = await db.query.socialAccounts.findFirst({ where: eq(schema.socialAccounts.id, id) });
    if (!account) return { ok: false, error: "That account no longer exists." };
    if (account.owner !== ownerKeyFor(user) && account.owner !== COMPANY_OWNER) {
      return { ok: false, error: `Only ${ownerLabel(account.owner)} can change this account.` };
    }
    await db
      .update(schema.socialAccounts)
      .set({ label, handle: cleanHandle(fd.get("handle")), url, active: fstr(fd.get("active")) === "on" })
      .where(eq(schema.socialAccounts.id, id));
    revalidateAll();
    return { ok: true, message: "Saved." };
  } catch (error) {
    console.error("updateAccount database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}
