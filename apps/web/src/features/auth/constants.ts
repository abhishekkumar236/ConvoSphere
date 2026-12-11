/** The httpOnly cookie holding the api's access token. Also read by proxy.ts. */
export const SESSION_COOKIE = "session";

/** /login?session=expired: the api refused the token, so proxy.ts deletes the cookie. */
export const EXPIRED_SESSION_QUERY = { key: "session", value: "expired" } as const;
