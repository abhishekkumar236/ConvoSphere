import type { ReactNode } from "react";
import { buttonClass } from "./buttonClass";

/** The form's main button. While the form is sending it shows `pendingLabel` and can't be pressed again. */
export function SubmitButton({ pending, pendingLabel, children }: { pending: boolean; pendingLabel: string; children: ReactNode }) {
  return (
    <button type="submit" disabled={pending} className={`${buttonClass("primary", "lg")} w-full`}>
      {pending && <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" />}
      {pending ? pendingLabel : children}
    </button>
  );
}
