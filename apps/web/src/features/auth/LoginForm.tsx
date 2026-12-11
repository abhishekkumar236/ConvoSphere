"use client";

import { useActionState } from "react";
import { FormAlert } from "@/components/ui/FormAlert";
import { PasswordField } from "@/components/ui/PasswordField";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { TextField } from "@/components/ui/TextField";
import { useFocusFirstError } from "@/lib/useFocusFirstError";
import { logIn } from "./actions";
import type { FormState } from "@/lib/formState";
import type { LoginField } from "./formState";

const EMPTY: FormState<LoginField> = {};

// noValidate: the Server Action checks with the api's schema and words every error the same way.
export function LoginForm({ sessionExpired }: { sessionExpired: boolean }) {
  const [state, formAction, pending] = useActionState(logIn, EMPTY);
  const formRef = useFocusFirstError(state);

  return (
    <form ref={formRef} action={formAction} noValidate className="grid gap-5">
      {state.message ? (
        <FormAlert tone="error">{state.message}</FormAlert>
      ) : (
        sessionExpired && <FormAlert tone="info">Your session ended. Log in again to continue.</FormAlert>
      )}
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
        autoComplete="current-password"
        required
        error={state.fieldErrors?.password}
      />
      <SubmitButton pending={pending} pendingLabel="Logging in…">
        Log in
      </SubmitButton>
    </form>
  );
}
