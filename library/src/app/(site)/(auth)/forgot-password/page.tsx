import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "@/features/auth/forms";

export const metadata: Metadata = { title: "Reset your password", robots: { index: false } };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="text-4xl text-ink">Forgot your password?</h1>
      <p className="mt-2 text-ink-soft">Enter your email address and we’ll send you a link to choose a new one.</p>
      <div className="mt-6">
        <ForgotPasswordForm />
      </div>
      <p className="mt-6 text-center text-sm text-ink-soft">
        <Link href="/sign-in" className="font-medium text-ink underline-offset-2 hover:underline">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
