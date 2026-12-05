import type { Metadata } from "next";
import Link from "next/link";
import { ResetPasswordForm } from "@/features/auth/forms";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false }, referrer: "no-referrer" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" && /^[A-Za-z0-9_-]{8,200}$/.test(sp.token) ? sp.token : null;
  return (
    <>
      <h1 className="text-4xl text-ink">Choose a new password</h1>
      {token && !sp.error ? (
        <div className="mt-6">
          <ResetPasswordForm token={token} />
        </div>
      ) : (
        <>
          <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">
            This reset link is invalid or has expired.
          </p>
          <p className="mt-6 text-center text-sm">
            <Link href="/forgot-password" className="btn btn-primary">
              Request a new link
            </Link>
          </p>
        </>
      )}
    </>
  );
}
