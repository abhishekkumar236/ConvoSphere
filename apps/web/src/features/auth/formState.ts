// The fields of the login and sign-up forms. Shared by the Server Actions and the client forms.

export const LOGIN_FIELDS = ["email", "password"] as const;
export const SIGNUP_FIELDS = ["username", "email", "password"] as const;

export type LoginField = (typeof LOGIN_FIELDS)[number];
export type SignupField = (typeof SIGNUP_FIELDS)[number];
