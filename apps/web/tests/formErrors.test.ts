import { describe, expect, it } from "vitest";
import { CreateUserSchema } from "types/validators/users";
import { ApiError } from "@/lib/ApiClient";
import { fieldErrorsFrom, formStateFromApiError, issuesFromZod, MESSAGES } from "@/lib/formErrors";
import { SIGNUP_FIELDS } from "@/features/auth/formState";

describe("fieldErrorsFrom", () => {
  it("keeps the first message per known field and ignores other paths", () => {
    const issues = [
      { path: "password", message: "first" },
      { path: "password", message: "second" },
      { path: "unknown", message: "ignored" },
    ];
    expect(fieldErrorsFrom(issues, SIGNUP_FIELDS)).toEqual({ password: "first" });
  });

  it("reads the api's own zod schema: an empty sign-up form has an error on every field", () => {
    const result = CreateUserSchema.safeParse({ username: "", email: "", password: "" });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(Object.keys(fieldErrorsFrom(issuesFromZod(result.error), SIGNUP_FIELDS)).sort()).toEqual(["email", "password", "username"]);
  });
});

describe("formStateFromApiError", () => {
  const byStatus = { 401: "Email or password is wrong." };

  it("uses the form's own words for the statuses it expects", () => {
    expect(formStateFromApiError(new ApiError(401, "Invalid email or password"), SIGNUP_FIELDS, byStatus)).toEqual({
      message: "Email or password is wrong.",
    });
  });

  it("shows the api's field details next to the fields, with no message on top", () => {
    const error = new ApiError(400, "Validation failed", [{ path: "email", message: "Invalid email address" }]);
    expect(formStateFromApiError(error, SIGNUP_FIELDS, byStatus)).toEqual({ fieldErrors: { email: "Invalid email address" } });
  });

  it.each([
    [429, MESSAGES.tooManyTries],
    [500, MESSAGES.unreachable],
    [503, MESSAGES.unreachable],
    [418, "I'm a teapot"],
  ])("status %i → %s", (status, message) => {
    expect(formStateFromApiError(new ApiError(status, "I'm a teapot"), SIGNUP_FIELDS, byStatus)).toEqual({ message });
  });

  it("rethrows anything that isn't an ApiError (a bug, not a form problem)", () => {
    const bug = new Error("boom");
    expect(() => formStateFromApiError(bug, SIGNUP_FIELDS, byStatus)).toThrow(bug);
  });
});
