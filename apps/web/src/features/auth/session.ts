import "server-only";
import { cookies } from "next/headers";
import { z } from "zod";
import { SESSION_COOKIE } from "./constants";

const TokenClaimsSchema = z.object({
  id: z.number().int().positive(),
  /** Seconds since 1970 (JWT `exp`). */
  exp: z.number().int().positive(),
});

export type TokenClaims = z.infer<typeof TokenClaimsSchema>;

export interface Session {
  token: string;
  userId: number;
}

/**
 * The account id and expiry inside the api's token, read WITHOUT checking the signature: Next
 * only uses them to set the cookie's lifetime and to know which account to ask the api for. The
 * api checks the signature on every call. "aaa.eyJpZCI6NywiZXhwIjoxNzY1MzAwMDAwfQ.ccc" →
 * { id: 7, exp: 1765300000 }; anything else → null.
 */
export function readTokenClaims(token: string): TokenClaims | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const claims = TokenClaimsSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    return claims.success ? claims.data : null;
  } catch {
    return null; // Not base64url JSON.
  }
}

/** The cookie lives exactly as long as the token: there is no refresh token. */
export function sessionCookieOptions(claims: TokenClaims) {
  return {
    httpOnly: true,
    // Browsers accept Secure cookies on http://localhost, so this holds in Docker too.
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(claims.exp * 1000),
  } as const;
}

/** Only from a Server Action: cookies can't be set while a page renders. */
export async function saveSession(token: string): Promise<void> {
  const claims = readTokenClaims(token);
  if (!claims) {
    throw new Error("The api returned an access token without id and exp");
  }
  (await cookies()).set(SESSION_COOKIE, token, sessionCookieOptions(claims));
}

/** The session in the request's cookie, or null when there is none or it has expired. */
export async function readSession(now = Date.now()): Promise<Session | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const claims = token ? readTokenClaims(token) : null;
  if (!token || !claims || claims.exp * 1000 <= now) return null;
  return { token, userId: claims.id };
}

export async function deleteSession(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}
