"use server";

import { redirect } from "next/navigation";
// The subpath, not "types": the package root re-exports with ".js" paths Turbopack can't map to .ts.
import { CreateUserSchema, UserLoginSchema } from "types/validators/users";
import { authApi } from "./authApi";
import { fieldErrorsFrom, formStateFromApiError, formText, issuesFromZod } from "@/lib/formErrors";
import type { FormState } from "@/lib/formState";
import { LOGIN_FIELDS, SIGNUP_FIELDS, type LoginField, type SignupField } from "./formState";
import { deleteSession, saveSession } from "./session";

// Checked here with the api's own zod schemas first, so a bad form never reaches the api.
// redirect() stays outside try/catch: it works by throwing.

export async function logIn(_previous: FormState<LoginField>, formData: FormData): Promise<FormState<LoginField>> {
  const values = { email: formText(formData, "email").trim() };
  const input = UserLoginSchema.safeParse({ ...values, password: formText(formData, "password") });
  if (!input.success) {
    return { values, fieldErrors: fieldErrorsFrom(issuesFromZod(input.error), LOGIN_FIELDS) };
  }

  try {
    const { access_token } = await authApi().logIn(input.data);
    await saveSession(access_token);
  } catch (error) {
    // Same words for "no such email" and "wrong password", like the api.
    return { values, ...formStateFromApiError(error, LOGIN_FIELDS, { 401: "Email or password is wrong." }) };
  }
  redirect("/home");
}

export async function signUp(_previous: FormState<SignupField>, formData: FormData): Promise<FormState<SignupField>> {
  const values = { username: formText(formData, "username").trim(), email: formText(formData, "email").trim() };
  const input = CreateUserSchema.safeParse({ ...values, password: formText(formData, "password") });
  if (!input.success) {
    return { values, fieldErrors: fieldErrorsFrom(issuesFromZod(input.error), SIGNUP_FIELDS) };
  }

  try {
    const { access_token } = await authApi().signUp(input.data);
    await saveSession(access_token);
  } catch (error) {
    return {
      values,
      ...formStateFromApiError(error, SIGNUP_FIELDS, {
        409: "That email or username already has an account. Log in, or pick another.",
      }),
    };
  }
  redirect("/home");
}

/** The api has no logout: its token stays valid until it expires, but this browser forgets it. */
export async function logOut(): Promise<void> {
  await deleteSession();
  redirect("/login");
}
