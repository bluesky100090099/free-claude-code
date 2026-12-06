import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PasskeySignInButton, SignInForm } from "@/features/auth/forms";
import { safeNextPath } from "@/lib/safe-redirect";
import { getCurrentUser } from "@/server/auth/viewer";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const sp = await searchParams;
  const next = safeNextPath(sp.next);
  if (await getCurrentUser()) redirect(next);
  const linkProblem = sp.error === "verification";
  return (
    <>
      <h1 className="text-4xl text-ink">Welcome back</h1>
      <p className="mt-2 text-ink-soft">Sign in to read your books and pick up where you left off.</p>
      {linkProblem ? (
        <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">
          That confirmation link is invalid or has expired. Sign in and we’ll send you a new one.
        </p>
      ) : null}
      <div className="mt-6">
        <SignInForm next={next} />
      </div>
      <div className="my-5 flex items-center gap-3 text-xs uppercase tracking-wide text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>
      <PasskeySignInButton next={next} />
      <p className="mt-6 text-center text-sm text-ink-soft">
        New here?{" "}
        <Link href="/sign-up" className="font-medium text-ink underline-offset-2 hover:underline">
          Create an account
        </Link>
      </p>
    </>
  );
}
