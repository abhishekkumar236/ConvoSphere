"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { buttonClass } from "@/components/ui/buttonClass";
import type { RoomActionResult } from "./actions";

interface ConfirmActionProps {
  /** The button, e.g. "Delete room". */
  label: string;
  /** What happens, asked before doing it: "Delete this room for everyone? This can't be undone." */
  question: string;
  /** The confirming button, e.g. "Delete for everyone". */
  confirmLabel: string;
  pendingLabel: string;
  /** A Server Action bound to the room; it navigates away on success. */
  action: () => Promise<RoomActionResult>;
}

/** A destructive button that asks first, in place (no dialog). */
export function ConfirmAction({ label, question, confirmLabel, pendingLabel, action }: ConfirmActionProps) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const cancelRef = useRef<HTMLButtonElement>(null);

  // The safe choice gets focus when the question appears.
  useEffect(() => {
    if (asking) cancelRef.current?.focus();
  }, [asking]);

  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className={buttonClass("secondary")}>
        {label}
      </button>
    );
  }

  const confirm = () =>
    startTransition(async () => {
      setError(null);
      const result = await action();
      if (result.error) setError(result.error);
    });

  return (
    <fieldset aria-label={label} className="glass w-full max-w-md rounded-2xl p-4">
      <p className="text-[15px]">{question}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={confirm} disabled={pending} className={buttonClass("danger")}>
          {pending ? pendingLabel : confirmLabel}
        </button>
        <button ref={cancelRef} type="button" onClick={() => setAsking(false)} disabled={pending} className={buttonClass("ghost")}>
          Cancel
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}
