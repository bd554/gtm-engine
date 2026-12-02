/**
 * GET /api/google/connect — "Connect Gmail": sends the signed-in teammate to
 * Google to allow the GTM engine to write drafts into their work
 * Gmail and see which were sent (src/lib/gmail.ts). Google sends them back to
 * /api/google/callback.
 */
import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { gmailConfigured, googleAuthUrl, signState } from "@/lib/gmail";
import { senderFor } from "@/lib/sender";

export const dynamic = "force-dynamic";

const STATE_COOKIE = "ih_gmail_state";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(`${env.appUrl}/login?next=%2Freach-out`);
  if (!user.permissions.has("outbox.send")) return NextResponse.redirect(`${env.appUrl}/reach-out?gmail=no-permission`);
  if (!gmailConfigured()) return NextResponse.redirect(`${env.appUrl}/reach-out?gmail=not-set-up`);
  const sender = await senderFor(user.email);
  const nonce = randomBytes(18).toString("base64url");
  const res = NextResponse.redirect(googleAuthUrl(signState(sender.address, user.email.toLowerCase(), nonce), sender.address));
  res.cookies.set(STATE_COOKIE, nonce, { httpOnly: true, secure: env.appUrl.startsWith("https"), sameSite: "lax", path: "/api/google", maxAge: 15 * 60 });
  return res;
}
