import { NextResponse, type NextRequest } from "next/server";
import { EXPIRED_SESSION_QUERY, SESSION_COOKIE } from "@/features/auth/constants";

/** Pages for people who are logged in. */
const SIGNED_IN_PREFIXES = ["/home", "/rooms"];

function isSignedInPage(pathname: string): boolean {
  return SIGNED_IN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * Redirects only, from whether the session cookie exists. It never decides who someone is:
 * the pages ask the api, which checks the token.
 *   /home or /rooms/..., no cookie → /login
 *   /login or /signup, cookie      → /home
 *   /login?session=expired         → shown, and the refused cookie is deleted (else /home ↔ /login loop)
 */
export function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  const hasSession = request.cookies.has(SESSION_COOKIE);

  if (isSignedInPage(pathname)) {
    return hasSession ? NextResponse.next() : NextResponse.redirect(new URL("/login", request.url));
  }

  if (searchParams.get(EXPIRED_SESSION_QUERY.key) === EXPIRED_SESSION_QUERY.value) {
    const response = NextResponse.next();
    response.cookies.delete(SESSION_COOKIE);
    return response;
  }

  return hasSession ? NextResponse.redirect(new URL("/home", request.url)) : NextResponse.next();
}

export const config = {
  matcher: ["/home/:path*", "/rooms/:path*", "/login", "/signup"],
};
