import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { ApiError } from "@/lib/ApiClient";
import { authApi, type Account } from "./authApi";
import { EXPIRED_SESSION_QUERY } from "./constants";
import { readSession, type Session } from "./session";

/** The session, or /login when there is none. For pages and Server Actions that need one. */
export async function requireSession(): Promise<Session> {
  const session = await readSession();
  if (!session) redirect("/login");
  return session;
}

/**
 * The api refused the token (401): end the session at /login?session=expired, where proxy.ts
 * deletes the cookie. Anything else is returned untouched for the caller to handle.
 */
export function redirectIfSessionRefused(error: unknown): unknown {
  if (error instanceof ApiError && error.status === 401) {
    redirect(`/login?${EXPIRED_SESSION_QUERY.key}=${EXPIRED_SESSION_QUERY.value}`);
  }
  return error;
}

/**
 * The logged-in person, asked from the api (the real check; proxy.ts only looks for the cookie).
 * No session → /login. Token refused (401) or account gone (404) → /login?session=expired.
 * Once per render, however many components ask.
 */
export const getCurrentAccount = cache(async (): Promise<Account> => {
  const session = await requireSession();

  try {
    return await authApi().account(session.userId, session.token);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      redirect(`/login?${EXPIRED_SESSION_QUERY.key}=${EXPIRED_SESSION_QUERY.value}`);
    }
    throw redirectIfSessionRefused(error);
  }
});
