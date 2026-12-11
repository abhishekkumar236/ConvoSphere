"use client";

import { buttonClass } from "@/components/ui/buttonClass";

// Shown when the api can't be reached or answers unexpectedly. The details stay in the server log.
export default function AppError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 lg:py-16">
      <section className="glass max-w-xl rounded-3xl p-6 sm:p-8">
        <h1 className="font-display text-2xl font-semibold">We couldn&apos;t load your account</h1>
        <p className="mt-2 leading-relaxed text-muted">ConvoSphere isn&apos;t answering right now. Try again in a moment.</p>
        <button type="button" onClick={() => retry()} className={`${buttonClass("primary")} mt-6`}>
          Try again
        </button>
      </section>
    </main>
  );
}
