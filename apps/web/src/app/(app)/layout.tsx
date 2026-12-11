import type { ReactNode } from "react";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { buttonClass } from "@/components/ui/buttonClass";
import { logOut } from "@/features/auth/actions";

// Pages for logged-in people. The background is still (no aurora), so rooms and calls stay calm.
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(60%_45%_at_15%_0%,rgb(var(--glow)/0.16),transparent)]"
      />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 sm:px-8">
        <Logo />
        <div className="flex items-center gap-1 sm:gap-2">
          <ThemeToggle />
          <form action={logOut}>
            <button type="submit" className={buttonClass("ghost")}>
              Log out
            </button>
          </form>
        </div>
      </header>
      {children}
    </>
  );
}
