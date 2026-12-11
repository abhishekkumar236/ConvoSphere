// What a form shows after a failed submit. Used by Server Actions and client forms alike,
// so nothing server-only here.

/** Empty ({}) before the first submit. */
export interface FormState<Field extends string> {
  /** About the whole form, e.g. "Email or password is wrong." */
  message?: string;
  /** The first problem per field: { password: "Minimum password length is 8 characters" }. */
  fieldErrors?: Partial<Record<Field, string>>;
  /** What the person typed, put back after the error. Never a password. */
  values?: Partial<Record<Field, string>>;
}
