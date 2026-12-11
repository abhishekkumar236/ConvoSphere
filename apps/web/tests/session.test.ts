import { describe, expect, it } from "vitest";
import { readTokenClaims, sessionCookieOptions } from "@/features/auth/session";

/** A JWT-shaped string with this payload. The signature isn't checked by Next, so any text works. */
const token = (payload: unknown) => `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;

describe("readTokenClaims", () => {
  it("reads id and exp from the token's payload", () => {
    expect(readTokenClaims(token({ id: 7, email: "a@b.co", iat: 1, exp: 1765300000 }))).toEqual({ id: 7, exp: 1765300000 });
  });

  it.each([
    ["no payload part", "just-one-part"],
    ["payload isn't base64url JSON", "a.%%%.c"],
    ["exp missing", token({ id: 7 })],
    ["id isn't a positive whole number", token({ id: "7", exp: 1765300000 })],
  ])("returns null when %s", (_case, value) => {
    expect(readTokenClaims(value)).toBeNull();
  });
});

describe("sessionCookieOptions", () => {
  it("is httpOnly, SameSite=Lax, whole-site, and expires exactly when the token does", () => {
    expect(sessionCookieOptions({ id: 7, exp: 1765300000 })).toEqual({
      httpOnly: true,
      secure: false, // NODE_ENV is "test"; true in production.
      sameSite: "lax",
      path: "/",
      expires: new Date(1765300000 * 1000),
    });
  });
});
