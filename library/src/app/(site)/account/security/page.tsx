import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { formatDate } from "@/lib/format";
import { safeNextPath } from "@/lib/safe-redirect";
import { describeUserAgent } from "@/server/account/settings";
import { getCurrentUser } from "@/server/auth/viewer";
import { listPasskeys, recentSecurityEvents, SECURITY_EVENT_LABELS } from "@/server/security/events";
import { PasskeyManager, ReauthenticateNotice, TwoFactorManager } from "./SecurityForms";

export const metadata: Metadata = { title: "Sign-in and security", robots: { index: false } };

export default async function SecurityPage({ searchParams }: PageProps<"/account/security">) {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/sign-in?next=/account/security");
  const sp = await searchParams;
  const adminRequired = sp.required === "admin" && viewer.role === "admin";
  const next = safeNextPath(sp.next, "/admin");
  const [keys, events] = await Promise.all([listPasskeys(viewer.id), recentSecurityEvents(viewer.id, 15)]);
  const isAdmin = viewer.role === "admin";

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <p className="eyebrow">
        <Link href="/account" className="underline-offset-2 hover:underline">Your account</Link>
      </p>
      <h1 className="mt-2 text-5xl text-ink">Sign-in and security</h1>

      {adminRequired ? (
        <div role="alert" className="mt-6 rounded-xl border border-ember/40 bg-ember/5 p-4" data-testid="admin-mfa-required">
          <p className="font-semibold text-ink">Administrator access needs two-step verification</p>
          <p className="mt-1 text-sm text-ink-soft">
            {viewer.twoFactorEnabled
              ? "This session was opened without your second step. Sign out and sign in again with your authenticator code, a backup code or a passkey."
              : "Turn on two-step verification below, then you can open the admin area."}
          </p>
        </div>
      ) : null}

      {viewer.twoFactorEnabled && !viewer.secondFactor ? <ReauthenticateNotice next={adminRequired ? next : "/account/security"} /> : null}

      <section aria-labelledby="tfa-h" className="card mt-8 p-6">
        <h2 id="tfa-h" className="text-2xl text-ink">Two-step verification</h2>
        <p className="mt-2 text-sm text-ink-soft">
          After your password, we ask for a 6-digit code from an authenticator app on your phone or computer. It uses the open TOTP standard (RFC 6238), so any
          authenticator app works, including Authy, Bitwarden Authenticator, Google Authenticator, Microsoft Authenticator, 1Password and others. Those apps
          don’t need any special connection to this site: you add us by scanning a QR code once.
          {isAdmin ? " Administrators must keep it turned on." : " It’s optional for readers, and recommended."}
        </p>
        <div className="mt-4">
          <TwoFactorManager enabled={viewer.twoFactorEnabled} canDisable={!isAdmin} canChange={!viewer.twoFactorEnabled || viewer.secondFactor} />
        </div>
      </section>

      <section aria-labelledby="pk-h" className="card mt-6 p-6">
        <h2 id="pk-h" className="text-2xl text-ink">Passkeys and security keys</h2>
        <p className="mt-2 text-sm text-ink-soft">
          A passkey lets you sign in without typing a password, using the screen lock of your phone or computer (fingerprint, face or PIN) or a hardware security key
          (FIDO2, such as a YubiKey). Your fingerprint or face never leaves your device and is never sent to us: the device only uses it to unlock a key, and we only
          store that key’s public half. You can add several, so a spare key or a second device can get you in if one is lost.
        </p>
        <details className="mt-3 text-sm text-ink-soft">
          <summary className="cursor-pointer font-medium text-ink">What depends on your device</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Fingerprint or face unlock is offered only if your device has it set up (for example Touch ID, Face ID, Windows Hello or an Android screen lock). Otherwise the device asks for its PIN or password.</li>
            <li>Whether a passkey is synced to your other devices depends on where it’s saved (for example iCloud Keychain, Google Password Manager or a password manager). Keys saved on a hardware security key stay on that key.</li>
            <li>Hardware security keys work over USB, NFC or Bluetooth where your browser and device support them; some keys need a PIN to be set first.</li>
            <li>Very old browsers don’t support passkeys. Your password and two-step verification still work there.</li>
          </ul>
        </details>
        <div className="mt-4">
          <PasskeyManager
            canAdd={viewer.secondFactor || !viewer.twoFactorEnabled}
            keys={keys.map((k) => ({ id: k.id, name: k.name ?? "Passkey", kind: k.deviceType === "multiDevice" ? "Synced passkey" : "Device-bound key or security key", added: formatDate(k.createdAt) }))}
          />
        </div>
      </section>

      <section aria-labelledby="rec-h" className="card mt-6 p-6">
        <h2 id="rec-h" className="text-2xl text-ink">If you lose access</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-soft">
          <li>Keep your backup codes somewhere safe and offline. Each one works once, instead of an authenticator code.</li>
          <li>Add a second passkey or security key as a spare.</li>
          <li>Resetting your password by email does not turn off two-step verification.</li>
          <li>
            If you lose every way in, read <Link href="/help/account-recovery" className="underline-offset-2 hover:underline">how account recovery works</Link>.
          </li>
        </ul>
      </section>

      <section aria-labelledby="ev-h" className="card mt-6 p-6">
        <h2 id="ev-h" className="text-2xl text-ink">Recent security activity</h2>
        {events.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Nothing yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line/70 text-sm" data-testid="security-events">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span className="text-ink">{SECURITY_EVENT_LABELS[e.type as keyof typeof SECURITY_EVENT_LABELS] ?? e.type}</span>
                <span className="text-muted">
                  {formatDate(e.createdAt)}
                  {e.userAgent ? ` · ${describeUserAgent(e.userAgent)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">Something you don’t recognise? Change your password and sign out other sessions from your account page.</p>
      </section>
    </div>
  );
}
