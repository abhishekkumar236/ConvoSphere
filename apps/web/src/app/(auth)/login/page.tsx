import type { Metadata } from "next";
import Link from "next/link";
import { inlineLinkClass } from "@/components/ui/inlineLinkClass";
import { AuthScreen } from "@/features/auth/AuthScreen";
import { EXPIRED_SESSION_QUERY } from "@/features/auth/constants";
import { LoginForm } from "@/features/auth/LoginForm";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sessionExpired = (await searchParams)[EXPIRED_SESSION_QUERY.key] === EXPIRED_SESSION_QUERY.value;

  return (
    <AuthScreen
      title="Welcome back."
      intro="Log in with the email you signed up with."
      footer={
        <>
          New to ConvoSphere?{" "}
          <Link href="/signup" className={inlineLinkClass}>
            Create an account
          </Link>
        </>
      }
    >
      <LoginForm sessionExpired={sessionExpired} />
    </AuthScreen>
  );
}
