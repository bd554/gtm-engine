"use server";

import { redirect } from "next/navigation";
import { clearLoginCookie, createLoginLink, getCurrentUser, safeNext, signInWithCode } from "@/lib/auth";
import { normEmail } from "@/lib/format";

export type LoginState =
  | { stage: "form"; error?: string; email?: string }
  | { stage: "sent"; email: string; msLeft: number; devLink?: string; devCode?: string };

/** Step 1: email a code and link, and mark this browser as the one waiting. */
export async function requestLink(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = normEmail(String(formData.get("email") ?? ""));
  if (!email) return { stage: "form", error: "Enter a valid email address.", email: String(formData.get("email") ?? "") };
  const res = await createLoginLink(email, safeNext(formData.get("next")));
  if (!res.ok) {
    return {
      stage: "form",
      email,
      error:
        res.reason === "rate_limited"
          ? "Too many codes asked for in the last hour. Try again later."
          : "We couldn't send the email right now. Try again in a minute.",
    };
  }
  return { stage: "sent", email, msLeft: res.msLeft, devLink: res.devLink, devCode: res.devCode };
}

export type CodeState = { error?: string; tooMany?: boolean };

/** Step 2a: the 6-digit code, typed in the tab that asked for it. */
export async function verifyCode(_prev: CodeState, formData: FormData): Promise<CodeState> {
  const next = safeNext(formData.get("next")) || "/";
  if (await getCurrentUser()) redirect(next);
  const email = normEmail(String(formData.get("email") ?? ""));
  const code = String(formData.get("code") ?? "").replace(/\D/g, "");
  if (code.length !== 6) return { error: "Enter the 6-digit code from the email." };
  const res = await signInWithCode(email, code);
  if (!res.ok) {
    return res.reason === "too_many"
      ? { error: "Too many wrong tries for this code.", tooMany: true }
      : { error: "That code isn't right. Check the newest email from us and try again." };
  }
  redirect(next);
}

/** "Start again": this browser stops waiting for the old code and link. */
export async function cancelLogin(): Promise<void> {
  await clearLoginCookie();
}
