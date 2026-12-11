import type { ReactNode } from "react";

interface AuthScreenProps {
  title: string;
  intro: string;
  /** The form. */
  children: ReactNode;
  /** Under the form, e.g. the link to the other screen. */
  footer: ReactNode;
}

/**
 * Login and sign-up: a large heading over the aurora, the form on a frosted panel beside it
 * (stacked on phones). Lives inside (auth)/layout.tsx's <main>.
 */
export function AuthScreen({ title, intro, children, footer }: AuthScreenProps) {
  return (
    <>
      <div>
        <h1 className="max-w-[12ch] font-display text-4xl leading-[1.05] font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl">
          {title}
        </h1>
        <p className="mt-4 max-w-[40ch] text-lg leading-relaxed text-muted">{intro}</p>
      </div>
      <section aria-label={title} className="glass rounded-3xl p-6 sm:p-8">
        {children}
        <p className="mt-6 border-t border-line pt-6 text-center text-[15px] text-muted">{footer}</p>
      </section>
    </>
  );
}
