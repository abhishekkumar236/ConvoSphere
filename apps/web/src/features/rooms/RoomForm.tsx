"use client";

import { useActionState } from "react";
import { FormAlert } from "@/components/ui/FormAlert";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { TextAreaField, TextField } from "@/components/ui/TextField";
import type { FormState } from "@/lib/formState";
import { useFocusFirstError } from "@/lib/useFocusFirstError";
import { ROOM_LIMITS, type RoomField } from "./formState";

const EMPTY: FormState<RoomField> = {};

interface RoomFormProps {
  /** createRoom, or updateRoom bound to the room. */
  action: (previous: FormState<RoomField>, formData: FormData) => Promise<FormState<RoomField>>;
  initial?: { title: string; description: string };
  submitLabel: string;
  pendingLabel: string;
}

// noValidate: the Server Action checks with the api's schema and words every error the same way.
export function RoomForm({ action, initial, submitLabel, pendingLabel }: RoomFormProps) {
  const [state, formAction, pending] = useActionState(action, EMPTY);
  const formRef = useFocusFirstError(state);

  return (
    <form ref={formRef} action={formAction} noValidate className="grid gap-5">
      {state.message && <FormAlert tone="error">{state.message}</FormAlert>}
      <TextField
        label="Title"
        name="title"
        required
        maxLength={ROOM_LIMITS.title}
        defaultValue={state.values?.title ?? initial?.title}
        error={state.fieldErrors?.title}
      />
      <TextAreaField
        label="Description"
        name="description"
        required
        rows={4}
        maxLength={ROOM_LIMITS.description}
        hint="What's this room for? People see it before they join."
        defaultValue={state.values?.description ?? initial?.description}
        error={state.fieldErrors?.description}
      />
      <SubmitButton pending={pending} pendingLabel={pendingLabel}>
        {submitLabel}
      </SubmitButton>
    </form>
  );
}
