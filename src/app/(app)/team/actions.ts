"use server";

import { sendingDomain } from "@/lib/sender";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { requirePermission, AUTH_ENABLED } from "@/lib/auth";
import { env } from "@/lib/env";
import { fstr, normEmail, optInt } from "@/lib/format";
import { ALL_PERMISSIONS, DEFAULT_MEMBER_PERMISSIONS, type Permission } from "@/lib/rbac";
import { setSetting } from "@/lib/settings";
import type { ActionResult } from "@/components/admin/types";

const ROLE = z.enum(["admin", "member"]);
const clip = (n: number) => z.string().transform((s) => s.trim().slice(0, n));

/** Add a person (the "Add person" pop-up). No invite email is sent. */
export async function addPerson(formData: FormData): Promise<ActionResult> {
  await requirePermission("team.manage");
  const email = normEmail(fstr(formData.get("email")));
  const role = ROLE.safeParse(fstr(formData.get("role")) || "member");
  const name = clip(120).parse(fstr(formData.get("name")));
  if (!email || !role.success) return { ok: false, message: "That doesn't look like an email address." };

  try {
    const db = await getDb();
    const inserted = await db
      .insert(schema.users)
      .values({ email, name, role: role.data, active: true })
      .onConflictDoNothing({ target: schema.users.email })
      .returning({ id: schema.users.id });
    if (!inserted.length) return { ok: false, message: "That email is already on the team. Edit them in the list instead." };
    revalidatePath("/team");
    const loginInfo = AUTH_ENABLED ? `sign in at ${env.appUrl}/login with ${email} and get a link. ` : "";
    return { ok: true, message: `Added. ${loginInfo}No invite email is sent, so tell them yourself.` };
  } catch (error) {
    console.error("addPerson database error:", error);
    return { ok: false, message: "Database unavailable. Please try again later." };
  }
}

/** Change name, role or active (the Edit pop-up). Never leaves the team without an active admin. */
export async function updatePerson(formData: FormData): Promise<ActionResult> {
  const me = await requirePermission("team.manage");
  const id = optInt(formData.get("id"));
  const role = ROLE.safeParse(fstr(formData.get("role")));
  if (!id || !role.success) return { ok: false, message: "Something was missing. Try again." };
  const name = clip(120).parse(fstr(formData.get("name")));
  const active = formData.get("active") === "on";
  const sendFrom = fstr(formData.get("sendFrom")).trim().toLowerCase().slice(0, 200);
  const title = fstr(formData.get("title")).trim().slice(0, 60);
  const bookingUrl = fstr(formData.get("bookingUrl")).trim().slice(0, 300);
  const domain = sendingDomain();
  if (sendFrom && (!/^[^\s@<>]+@[^\s@<>]+$/.test(sendFrom) || sendFrom.split("@")[1] !== domain)) {
    return { ok: false, message: `The sending address must be an @${domain} address.` };
  }
  if (bookingUrl && !/^https:\/\/\S+$/.test(bookingUrl)) return { ok: false, message: "The booking link must start with https://." };

  try {
    const db = await getDb();
    const target = await db.query.users.findFirst({ where: eq(schema.users.id, id) });
    if (!target) return { ok: false, message: "Couldn't find that person. Reload the page." };

    if (target.id === me.id && !active) return { ok: false, message: "You can't switch yourself off. Ask another admin to do it." };

    const wasActiveAdmin = target.role === "admin" && target.active;
    const staysActiveAdmin = role.data === "admin" && active;
    if (wasActiveAdmin && !staysActiveAdmin) {
      const [{ others }] = await db
        .select({ others: sql<number>`count(*)::int` })
        .from(schema.users)
        .where(and(eq(schema.users.role, "admin"), eq(schema.users.active, true), ne(schema.users.id, id)));
      if (others === 0) return { ok: false, message: "There must always be at least one active admin. Make someone else an admin first." };
    }

    await db.update(schema.users).set({ name, role: role.data, active, sendFrom, title, bookingUrl }).where(eq(schema.users.id, id));
    // Someone switched off is signed out everywhere straight away.
    if (!active) await db.delete(schema.sessions).where(eq(schema.sessions.userId, id));
    revalidatePath("/team");
    return { ok: true, message: "Saved." };
  } catch (error) {
    console.error("updatePerson database error:", error);
    return { ok: false, message: "Database unavailable. Please try again later." };
  }
}

/** End every session a person has (they sign in again with a new link). Signing yourself out goes to the sign-in page (or home if auth is disabled). */
export async function signOutEverywhere(formData: FormData): Promise<ActionResult> {
  const me = await requirePermission("team.manage");
  const id = optInt(formData.get("id"));
  if (!id) return { ok: false, message: "Something was missing. Try again." };
  try {
    const db = await getDb();
    const target = await db.query.users.findFirst({ where: eq(schema.users.id, id) });
    if (!target) return { ok: false, message: "Couldn't find that person. Reload the page." };
    await db.delete(schema.sessions).where(eq(schema.sessions.userId, id));
    if (id === me.id) redirect(AUTH_ENABLED ? "/login" : "/");
    revalidatePath("/team");
    return { ok: true, message: `${target.name || target.email} is signed out everywhere.` };
  } catch (error) {
    console.error("signOutEverywhere database error:", error);
    return { ok: false, message: "Database unavailable. Please try again later." };
  }
}

/**
 * What members can do: the ticked `perm` values. The older `preset` values
 * ("all", "default") still work.
 */
export async function saveMemberPermissions(formData: FormData): Promise<ActionResult> {
  const me = await requirePermission("team.manage");
  const preset = fstr(formData.get("preset"));
  let perms: Permission[];
  if (preset === "all") perms = [...ALL_PERMISSIONS];
  else if (preset === "default") perms = [...DEFAULT_MEMBER_PERMISSIONS];
  else {
    const ticked = new Set(formData.getAll("perm").map(String));
    perms = ALL_PERMISSIONS.filter((p) => ticked.has(p));
  }
  try {
    await setSetting("rbac.memberPermissions", perms, me.email);
    revalidatePath("/", "layout");
    return { ok: true, message: "Saved. Members get the change on their next click." };
  } catch (error) {
    console.error("saveMemberPermissions database error:", error);
    return { ok: false, message: "Database unavailable. Please try again later." };
  }
}