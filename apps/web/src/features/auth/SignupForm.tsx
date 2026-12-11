"use client";

import { useActionState } from "react";
import { FormAlert } from "@/components/ui/FormAlert";
import { PasswordField } from "@/components/ui/PasswordField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { TextField } from "@/components/ui/TextField";
import { useFocusFirstError } from "@/lib/useFocusFirstError";
import { signUp } from "./actions";
import type { FormState } from "@/lib/formState";
import type { SignupField } from "./formState";

const EMPTY: FormState<SignupField> = {};

// noValidate: the Server Action checks with the api's schema and words every error the same way.
export function SignupForm() {
  const [state, formAction, pending] = useActionState(signUp, EMPTY);
  const formRef = useFocusFirstError(state);

  return (
    <form ref={formRef} action={formAction} noValidate className="grid gap-5">
      {state.message && <FormAlert tone="error">{state.message}</FormAlert>}
      <TextField
        label="Username"
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        required
        hint="Shown to people in your rooms and chats."
        defaultValue={state.values?.username}
        error={state.fieldErrors?.username}
      />
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        defaultValue={state.values?.email}
        error={state.fieldErrors?.email}
      />
      <PasswordField
        label="Password"
        name="password"
        autoComplete="new-password"
        required
        hint="At least 8 characters."
        error={state.fieldErrors?.password}
      />
      <SubmitButton pending={pending} pendingLabel="Creating your account…">
        Create account
      </SubmitButton>
    </form>
  );
}
