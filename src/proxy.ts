import { NextResponse, type NextRequest } from "next/server";

/**
 * Fast first check: pages need a session cookie, else go to /login.
 * The real check (is the session valid, is the user active, what can they do)
 * happens on the server in src/lib/auth.ts. API routes check their own keys.
 */
// "/hi/" is each sender's public page, the one link in outreach emails (src/app/hi).
const PUBLIC = ["/login", "/auth/", "/hi/"];

export function proxy(request: NextRequest) {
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
