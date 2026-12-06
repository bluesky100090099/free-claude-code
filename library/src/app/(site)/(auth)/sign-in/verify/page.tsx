import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { TwoFactorForm } from "@/features/auth/forms";
import { safeNextPath } from "@/lib/safe-redirect";
import { getCurrentUser } from "@/server/auth/viewer";

export const metadata: Metadata = { title: "Two-step verification", robots: { index: false } };

export default async function VerifyPage({ searchParams }: PageProps<"/sign-in/verify">) {
  const next = safeNextPath((await searchParams).next);
  if (await getCurrentUser()) redirect(next);
  return (
    <>
      <h1 className="text-4xl text-ink">Two-step verification</h1>
      <p className="mt-2 text-ink-soft">Open your authenticator app (for example Authy, Bitwarden Authenticator or Google Authenticator) and enter the current code for Lantern &amp; Leaf.</p>
      <div className="mt-6">
        <TwoFactorForm next={next} />
      </div>
      <p className="mt-6 text-sm text-ink-soft">
        Lost your phone and your backup codes? Your purchases are safe. <Link href="/help/account-recovery" className="font-medium text-ink underline-offset-2 hover:underline">How account recovery works</Link>
      </p>
      <p className="mt-2 text-sm">
        <Link href="/sign-in" className="text-ink-soft underline-offset-2 hover:underline">Start again</Link>
      </p>
    </>
  );
}
