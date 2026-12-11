import type { Metadata } from "next";
import Link from "next/link";
import { inlineLinkClass } from "@/components/ui/inlineLinkClass";
import { AuthScreen } from "@/features/auth/AuthScreen";
import { SignupForm } from "@/features/auth/SignupForm";

export const metadata: Metadata = { title: "Create your account" };

export default function SignupPage() {
  return (
    <AuthScreen
      title="Make yourself at home."
      intro="One account for every room, chat and call."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/login" className={inlineLinkClass}>
            Log in
          </Link>
        </>
      }
    >
      <SignupForm />
    </AuthScreen>
  );
}
