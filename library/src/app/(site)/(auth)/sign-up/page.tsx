import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignUpForm } from "@/features/auth/forms";
import { getCurrentUser } from "@/server/auth/viewer";

export const metadata: Metadata = { title: "Create an account", robots: { index: false } };

export default async function SignUpPage() {
  if (await getCurrentUser()) redirect("/library");
  return (
    <>
      <h1 className="text-4xl text-ink">Create your account</h1>
      <p className="mt-2 text-ink-soft">Keep your books, reading position and bookmarks in one place, on every device.</p>
      <div className="mt-6">
        <SignUpForm />
      </div>
      <p className="mt-6 text-center text-sm text-ink-soft">
        Already have an account?{" "}
        <Link href="/sign-in" className="font-medium text-ink underline-offset-2 hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
