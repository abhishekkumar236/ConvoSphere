import "server-only";
import type { ZodError } from "zod";
import type { FieldError } from "types";
import { ApiError } from "@/lib/ApiClient";
import type { FormState } from "./formState";

export const MESSAGES = {
  unreachable: "ConvoSphere isn't answering right now. Try again in a moment.",
  tooManyTries: "Too many tries. Wait a minute, then try again.",
} as const;

/** A text field from a submitted form; "" when missing or a file. */
export function formText(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/** zod's issues in the api's shape: path ["email"] → "email". */
export function issuesFromZod(error: ZodError): FieldError[] {
  return error.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message }));
}

/** The first message per known field; other paths are ignored. */
export function fieldErrorsFrom<Field extends string>(
  issues: readonly FieldError[],
  fields: readonly Field[],
): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {};
  for (const { path, message } of issues) {
    const field = fields.find((name) => name === path);
    if (field && errors[field] === undefined) errors[field] = message;
  }
  return errors;
}

/**
 * A failed api call as form state. `byStatus` words the answers this form expects,
 * e.g. { 401: "Email or password is wrong." }. Anything that isn't an ApiError is a bug: rethrown.
 */
export function formStateFromApiError<Field extends string>(
  error: unknown,
  fields: readonly Field[],
  byStatus: Partial<Record<number, string>>,
): FormState<Field> {
  if (!(error instanceof ApiError)) throw error;

  const fieldErrors = fieldErrorsFrom(error.details, fields);
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  const message =
    byStatus[error.status] ??
    (error.status === 429 ? MESSAGES.tooManyTries : error.status >= 500 ? MESSAGES.unreachable : error.message);
  return { message };
}
