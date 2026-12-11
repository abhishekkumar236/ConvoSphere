import type { ReactNode } from "react";
import { Aurora } from "@/components/Aurora";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Aurora />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 sm:px-8">
        <Logo />
        <ThemeToggle />
      </header>
      <main className="mx-auto grid max-w-6xl items-center gap-8 px-5 pt-6 pb-16 sm:px-8 lg:min-h-[calc(100dvh-5rem)] lg:grid-cols-[1fr_27rem] lg:gap-16 lg:pt-0 lg:pb-20">
        {children}
      </main>
    </>
  );
}
