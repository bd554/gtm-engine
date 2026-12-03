import { NextResponse, type NextRequest } from "next/server";

/**
 * Fast first check: pages need a session cookie, else go to /login.
 * The real check (is the session valid, is the user active, what can they do)
 * happens on the server in src/lib/auth.ts. API routes check their own keys.
 *
 * Login is currently disabled (AUTH_ENABLED = false in src/lib/auth.ts): every
 * page passes through and the server hands each request a synthetic admin user
 * (getSyntheticAdmin in src/lib/auth.ts). To turn the login wall back on,
 * restore the redirect below and set AUTH_ENABLED back to true.
 */
const LOGIN_ENABLED = false;
// "/hi/" is each sender's public page, the one link in outreach emails (src/app/hi).
const PUBLIC = ["/login", "/auth/", "/hi/"];

export function middleware(request: NextRequest) {
  if (!LOGIN_ENABLED) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p))) return NextResponse.next();
  if (request.cookies.has("ih_session")) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|brand/|favicon|robots.txt).*)"],
};