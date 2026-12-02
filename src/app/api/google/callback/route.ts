/**
 * GET /api/google/callback — Google sends the teammate back here after "Connect
 * Gmail". Checks the round trip is theirs, that they allowed both Gmail
 * permissions, and that the account is the one they send from; then stores
 * the (encrypted) refresh token. Back to Reach out with ?gmail=<result>.
 */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { exchangeCode, GMAIL_SCOPES, readState, saveGmailConnection } from "@/lib/gmail";
import { senderFor } from "@/lib/sender";

export const dynamic = "force-dynamic";

const STATE_COOKIE = "ih_gmail_state";

function back(result: string, extra = ""): NextResponse {
  const res = NextResponse.redirect(`${env.appUrl}/reach-out?gmail=${encodeURIComponent(result)}${extra}`);
  res.cookies.set(STATE_COOKIE, "", { path: "/api/google", maxAge: 0 });
  return res;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.get("error")) return back("cancelled");
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(`${env.appUrl}/login?next=%2Freach-out`);
  const nonce = req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${STATE_COOKIE}=([^;]+)`))?.[1] ?? "";
  const state = readState(url.searchParams.get("state") ?? "", nonce);
  if (!state || state.login !== user.email.toLowerCase()) return back("expired");
  const sender = await senderFor(user.email);
  if (sender.address !== state.address) return back("expired");

  const code = url.searchParams.get("code") ?? "";
  if (!code) return back("cancelled");
  const r = await exchangeCode(code);
  if (!r.ok) return back("failed");
  if (r.email !== sender.address) return back("wrong-account", `&account=${encodeURIComponent(r.email)}`);
  const granted = r.scopes.split(/\s+/);
  if (!GMAIL_SCOPES.filter((s) => s.includes("gmail.")).every((s) => granted.includes(s))) return back("missing-permission");

  await saveGmailConnection(sender.address, { refreshToken: r.refreshToken, email: r.email, by: user.email });
  return back("connected");
}
