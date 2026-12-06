import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChangePasswordForm, SignOutButton } from "@/features/auth/forms";
import { formatDate } from "@/lib/format";
import { activeSessions, describeUserAgent } from "@/server/account/settings";
import { getCurrentUser } from "@/server/auth/viewer";
import { ProfileForm, SessionSignOut, SignOutOthers } from "./AccountForms";

export const metadata: Metadata = { title: "Account", robots: { index: false } };

export default async function AccountPage() {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/sign-in?next=/account");
  const sessions = await activeSessions(viewer.id, viewer.sessionId);

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <p className="eyebrow">Your account</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-5xl text-ink">Account settings</h1>
        <SignOutButton />
      </div>
      <p className="mt-3 text-ink-soft">
        Signed in as <strong className="text-ink">{viewer.email}</strong>
        {viewer.role === "admin" ? " · Administrator" : null}. <Link href="/library" className="underline-offset-2 hover:underline">Go to my library</Link> · <Link href="/account/purchases" className="underline-offset-2 hover:underline">Purchases and downloads</Link>
      </p>

      <section aria-labelledby="profile-h" className="card mt-8 p-6">
        <h2 id="profile-h" className="text-2xl text-ink">Profile</h2>
        <div className="mt-4">
          <ProfileForm name={viewer.name} hemisphere={viewer.hemisphere} />
        </div>
        <p className="mt-4 text-sm text-muted">To change the email address on your account, contact us: your purchases are linked to it.</p>
      </section>

      <section aria-labelledby="security-h" className="card mt-6 p-6">
        <h2 id="security-h" className="text-2xl text-ink">Sign-in and security</h2>
        <p className="mt-2 text-sm text-ink-soft">
          Two-step verification: <strong className="text-ink" data-testid="account-2fa-status">{viewer.twoFactorEnabled ? "on" : "off"}</strong>.{" "}
          <Link href="/account/security" className="font-medium text-ink underline-offset-2 hover:underline">Manage two-step verification, passkeys and security keys</Link>
        </p>
      </section>

      <section aria-labelledby="password-h" className="card mt-6 p-6">
        <h2 id="password-h" className="text-2xl text-ink">Password</h2>
        <div className="mt-4 max-w-md">
          <ChangePasswordForm />
        </div>
      </section>

      <section aria-labelledby="sessions-h" className="card mt-6 p-6">
        <h2 id="sessions-h" className="text-2xl text-ink">Where you’re signed in</h2>
        <ul className="mt-4 divide-y divide-line/70" data-testid="session-list">
          {sessions.map((s) => {
            const label = describeUserAgent(s.userAgent);
            return (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium text-ink">
                    {label}
                    {s.current ? <span className="ml-2 rounded-full bg-moss/10 px-2 py-0.5 text-xs text-moss">This device</span> : null}
                  </p>
                  <p className="text-sm text-muted">Signed in {formatDate(s.createdAt)} · last active {formatDate(s.updatedAt)}</p>
                </div>
                {s.current ? null : <SessionSignOut sessionId={s.id} label={label} />}
              </li>
            );
          })}
        </ul>
        <div className="mt-4">
          <SignOutOthers hasOthers={sessions.length > 1} />
        </div>
      </section>
    </div>
  );
}
