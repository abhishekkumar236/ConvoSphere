import type { ReactNode } from "react";

/**
 * A message about the whole form. "error" is announced at once (role=alert) and can take focus;
 * "info" is announced politely (<output> = role=status).
 */
export function FormAlert({ tone, children }: { tone: "error" | "info"; children: ReactNode }) {
  return tone === "error" ? (
    <p role="alert" tabIndex={-1} className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">
      {children}
    </p>
  ) : (
    <output className="block rounded-xl border border-line bg-field px-4 py-3 text-sm">{children}</output>
  );
}
