import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Account recovery" };

export default function AccountRecoveryPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <p className="eyebrow">Help</p>
      <h1 className="mt-2 text-5xl text-ink">Getting back into your account</h1>
      <div className="prose-like mt-6 grid gap-4 text-ink-soft">
        <p>Your books and purchases stay linked to your account whatever happens. Try these in order:</p>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            <strong className="text-ink">Forgot your password?</strong> Use <Link href="/forgot-password" className="underline-offset-2 hover:underline">reset your password</Link>. We email a
            single-use link. If you use two-step verification, you’ll still be asked for your code afterwards.
          </li>
          <li>
            <strong className="text-ink">Lost your authenticator app?</strong> On the code screen choose “Use a backup code instead” and enter one of the backup codes you saved
            when you set it up. Each works once. Then make new codes or set up the app again under Account → Sign-in and security.
          </li>
          <li>
            <strong className="text-ink">Have a passkey or security key?</strong> Use “Sign in with a passkey or security key” on the sign-in page.
          </li>
          <li>
            <strong className="text-ink">Lost everything?</strong> Contact us from the email address on your account. Before we change anything we check that it’s really you,
            for example by confirming details of a past order and that you still receive email at that address. We can then turn off two-step verification; you’ll
            still need your password (or a password-reset email) to sign in, and we’ll email you to confirm the change. We will never ask for your password or your
            codes.
          </li>
        </ol>
        <p className="text-sm text-muted">This process takes longer than the others on purpose, so that nobody else can use it to take over your account.</p>
      </div>
    </div>
  );
}
