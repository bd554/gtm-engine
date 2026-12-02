/**
 * LOCAL DEVELOPMENT ONLY: sign in without an email, for testing.
 * Returns 404 unless running `next dev` on the local embedded database.
 * In production (NODE_ENV=production, any DATABASE_URL, or on Vercel) it does nothing.
 */
import { NextResponse } from "next/server";
import { findOrBootstrapUser, startSession } from "@/lib/auth";
import { normEmail } from "@/lib/format";
import { devOnly } from "@/lib/dev";

export async function GET(req: Request) {
  if (!devOnly()) return new NextResponse("Not found", { status: 404 });
  const url = new URL(req.url);
  const email = normEmail(url.searchParams.get("email"));
  const user = email ? await findOrBootstrapUser(email) : null;
  if (!user) return NextResponse.json({ error: "Unknown or inactive user" }, { status: 403 });
  await startSession(user.id);
  const next = url.searchParams.get("next") ?? "/";
  return NextResponse.redirect(new URL(next.startsWith("/") && !next.startsWith("//") ? next : "/", url.origin));
}
