/**
 * POST /api/auth/login-status: polled every few seconds by the waiting /login
 * screen ("check your email"). When the emailed link has been approved in any
 * browser (for example the Gmail app's own browser), this starts the session
 * here, but only for the browser holding the matching nonce cookie
 * (src/lib/auth.ts, claimApprovedLogin).
 *
 * Answers only { status: "waiting" | "signed_in" }, the same for any email, so
 * it can't be used to find out who is on the team. Public: the middleware skips
 * /api/, and there is no session yet.
 */
import { NextResponse, type NextRequest } from "next/server";
import { claimApprovedLogin, clearLoginCookie, getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/** Only our own pages may call this (it can set a session cookie). */
function fromOurPage(req: NextRequest): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(",")[0].trim();
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  if (!fromOurPage(req)) return NextResponse.json({ status: "waiting" }, { status: 403, headers: NO_STORE });

  // Signed in already (the link was opened in this same browser, or the code was typed in another tab).
  if (await getCurrentUser()) {
    await clearLoginCookie();
    return NextResponse.json({ status: "signed_in" }, { headers: NO_STORE });
  }
  const signedIn = await claimApprovedLogin();
  return NextResponse.json({ status: signedIn ? "signed_in" : "waiting" }, { headers: NO_STORE });
}
