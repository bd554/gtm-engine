"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth";
import { accountForPosting } from "@/lib/content-metrics";
import { isYmd, todayIST } from "@/lib/dates";
import { fstr } from "@/lib/format";
import { COMPANY_OWNER, ownerKeyFor } from "@/lib/owners";
import { PLATFORMS, type Platform } from "@/lib/vocab";
import type { ActionResult } from "@/components/content/types";
import { ACCOUNT_METRIC_FIELDS } from "@/components/content/fields";
import { hasAnyNumber, notANumber, parseAccountMetrics, upsertAccountSnapshot } from "../content/_lib/forms";

/**
 * Type an account's weekly numbers in by hand (when a screenshot was misread
 * or missing). Saving a week that already has numbers updates it; blank
 * fields keep what was there.
 */
export async function saveAccountNumbers(fd: FormData): Promise<ActionResult> {
  const user = await requirePermission("inbound.edit");
  const whose = fstr(fd.get("postAs"));
  const owner = whose === "me" ? ownerKeyFor(user) : whose === "company" ? COMPANY_OWNER : null;
  const platform = fstr(fd.get("platform"));
  if (!owner || !(PLATFORMS as readonly string[]).includes(platform)) return { ok: false, error: "Pick whose account and the platform." };
  const week = fstr(fd.get("week"));
  if (!isYmd(week) || week > todayIST()) return { ok: false, error: "Pick a day in the week these numbers are for (today or earlier)." };
  const bad = notANumber(fd, ACCOUNT_METRIC_FIELDS);
  if (bad) return { ok: false, error: `${bad} should be a number, like 2941 or 2.9K.` };
  const values = parseAccountMetrics(fd);
  if (!hasAnyNumber(values)) return { ok: false, error: "Type at least one number." };
  try {
    const account = await accountForPosting(owner, platform as Platform);
    await upsertAccountSnapshot({ accountId: account.id, week, values, source: "manual", notes: "", by: user.email });
    revalidatePath("/inbound");
    revalidatePath("/content/accounts");
    return { ok: true, message: "Numbers saved." };
  } catch (error) {
    console.error("saveAccountNumbers database error:", error);
    return { ok: false, error: "Database unavailable. Please try again later." };
  }
}
