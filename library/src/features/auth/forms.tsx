"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useCaptcha } from "./captcha";
import { authClient, authErrorMessage } from "./client";

const MIN = 10;
const MAX = 128;

function Field(props: {
  label: string;
  name: string;
  type: string;
  autoComplete: string;
  hint?: string;
  minLength?: number;
  maxLength?: number;
  defaultValue?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {props.label}
      </label>
      <input
        id={id}
        name={props.name}
        type={props.type}
        required
        autoComplete={props.autoComplete}
        minLength={props.minLength}
        maxLength={props.maxLength}
        defaultValue={props.defaultValue}
        aria-describedby={props.hint ? `${id}-hint` : undefined}
        className="field"
      />
      {props.hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
          {props.hint}
        </p>
      ) : null}
    </div>
  );
}

function PasswordField({ label, name, autoComplete, hint }: { label: string; name: string; autoComplete: "current-password" | "new-password"; hint?: string }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const isNew = autoComplete === "new-password";
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={id} className="block text-sm font-medium">
          {label}
        </label>
        <button type="button" onClick={() => setShown((v) => !v)} aria-controls={id} aria-pressed={shown} className="rounded px-1 text-xs font-medium text-ink-soft underline-offset-2 hover:underline">
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      <input
        id={id}
        name={name}
        type={shown ? "text" : "password"}
        required
        autoComplete={autoComplete}
        minLength={isNew ? MIN : undefined}
        maxLength={MAX}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="field"
      />
      {hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function FormShell({ onSubmit, children, error, busy, submit, captcha }: { onSubmit: (data: FormData) => Promise<void>; children: ReactNode; error: string | null; busy: boolean; submit: string; captcha?: ReturnType<typeof useCaptcha> }) {
  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    await onSubmit(new FormData(e.currentTarget));
  }
  return (
    <form onSubmit={handle} method="post" noValidate={false} className="grid gap-4" aria-busy={busy}>
      {children}
      {captcha?.element}
      {error ? (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger" data-testid="auth-error">
          {error}
        </p>
      ) : null}
      <button type="submit" className="btn btn-primary w-full" disabled={busy || (captcha ? !captcha.ready : false)}>
        {busy ? "Please wait…" : submit}
      </button>
    </form>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="status" className="rounded-xl border border-moss/30 bg-moss/5 p-4" data-testid="auth-notice">
      <p className="font-semibold text-ink">{title}</p>
      <div className="mt-1 text-sm text-ink-soft">{children}</div>
    </div>
  );
}

const str = (d: FormData, k: string) => String(d.get(k) ?? "");

export function SignInForm({ next }: { next: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const captcha = useCaptcha("sign-in");
  return (
    <FormShell
      submit="Sign in"
      error={error}
      busy={busy}
      captcha={captcha}
      onSubmit={async (d) => {
        setBusy(true);
        setError(null);
        const { data, error } = await authClient.signIn.email({ email: str(d, "email").trim(), password: str(d, "password"), callbackURL: next, fetchOptions: captcha.fetchOptions });
        captcha.reset();
        if (error) {
          setError(authErrorMessage(error));
          setBusy(false);
          return;
        }
        // Accounts with two-step verification get no session yet: ask for the code first.
        if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
          router.push(`/sign-in/verify?next=${encodeURIComponent(next)}`);
          return;
        }
        router.replace(next);
        router.refresh();
      }}
    >
      <Field label="Email" name="email" type="email" autoComplete="email" />
      <PasswordField label="Password" name="password" autoComplete="current-password" />
      <p className="-mt-2 text-right text-sm">
        <Link href="/forgot-password" className="text-ink-soft underline-offset-2 hover:underline">
          Forgot your password?
        </Link>
      </p>
    </FormShell>
  );
}

export function SignUpForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const captcha = useCaptcha("sign-up");
  if (sentTo) {
    return (
      <Notice title="Check your email">
        <p>
          We’ve sent a confirmation link to <strong>{sentTo}</strong>. Open it within an hour to finish creating your account. If you already have an account, we’ve emailed you instead.
        </p>
      </Notice>
    );
  }
  return (
    <FormShell
      submit="Create account"
      error={error}
      busy={busy}
      captcha={captcha}
      onSubmit={async (d) => {
        const password = str(d, "password");
        if (password.length < MIN) {
          setError(authErrorMessage({ code: "PASSWORD_TOO_SHORT" }));
          return;
        }
        setBusy(true);
        setError(null);
        const email = str(d, "email").trim();
        const { error } = await authClient.signUp.email({ name: str(d, "name").trim(), email, password, callbackURL: "/library?welcome=1", fetchOptions: captcha.fetchOptions });
        captcha.reset();
        setBusy(false);
        if (error) setError(authErrorMessage(error));
        else setSentTo(email);
      }}
    >
      <Field label="Name" name="name" type="text" autoComplete="name" maxLength={80} />
      <Field label="Email" name="email" type="email" autoComplete="email" />
      <PasswordField label="Password" name="password" autoComplete="new-password" hint="At least 10 characters. A few unrelated words make a strong, memorable password." />
    </FormShell>
  );
}

export function ForgotPasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const captcha = useCaptcha("password-reset");
  if (sent) {
    return (
      <Notice title="Check your email">
        <p>If an account exists for that address, we’ve sent a link to reset its password. The link works once and expires in an hour.</p>
      </Notice>
    );
  }
  return (
    <FormShell
      submit="Send reset link"
      error={error}
      busy={busy}
      captcha={captcha}
      onSubmit={async (d) => {
        setBusy(true);
        setError(null);
        const { error } = await authClient.requestPasswordReset({ email: str(d, "email").trim(), redirectTo: "/reset-password", fetchOptions: captcha.fetchOptions });
        captcha.reset();
        setBusy(false);
        if (error) setError(authErrorMessage(error));
        else setSent(true);
      }}
    >
      <Field label="Email" name="email" type="email" autoComplete="email" />
    </FormShell>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <Notice title="Password changed">
        <p>
          Your password has been changed and you’ve been signed out everywhere.{" "}
          <Link href="/sign-in" className="font-medium text-ink underline">
            Sign in with your new password
          </Link>
          .
        </p>
      </Notice>
    );
  }
  return (
    <FormShell
      submit="Change password"
      error={error}
      busy={busy}
      onSubmit={async (d) => {
        const password = str(d, "password");
        if (password.length < MIN) return setError(authErrorMessage({ code: "PASSWORD_TOO_SHORT" }));
        if (password !== str(d, "confirm")) return setError("The two passwords don’t match.");
        setBusy(true);
        setError(null);
        const { error } = await authClient.resetPassword({ newPassword: password, token });
        setBusy(false);
        if (error) setError(authErrorMessage(error.status === 400 ? { code: "INVALID_TOKEN" } : error));
        else setDone(true);
      }}
    >
      <PasswordField label="New password" name="password" autoComplete="new-password" hint="At least 10 characters." />
      <PasswordField label="Confirm new password" name="confirm" autoComplete="new-password" />
    </FormShell>
  );
}

export function ChangePasswordForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <>
      {done ? (
        <Notice title="Password changed">
          <p>Your other devices have been signed out.</p>
        </Notice>
      ) : null}
      <FormShell
        submit="Change password"
        error={error}
        busy={busy}
        onSubmit={async (d) => {
          const password = str(d, "password");
          if (password.length < MIN) return setError(authErrorMessage({ code: "PASSWORD_TOO_SHORT" }));
          setBusy(true);
          setError(null);
          setDone(false);
          const { error } = await authClient.changePassword({ currentPassword: str(d, "current"), newPassword: password, revokeOtherSessions: true });
          setBusy(false);
          if (error) return setError(authErrorMessage(error));
          setDone(true);
          router.refresh();
        }}
      >
        <PasswordField label="Current password" name="current" autoComplete="current-password" />
        <PasswordField label="New password" name="password" autoComplete="new-password" hint="At least 10 characters. Changing it signs out your other devices." />
      </FormShell>
    </>
  );
}

export function SignOutButton({ className = "btn btn-secondary" }: { className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setFailed(false);
          const { error } = await authClient.signOut();
          if (error) {
            setFailed(true);
            setBusy(false);
            return;
          }
          router.replace("/");
          router.refresh();
        }}
      >
        {busy ? "Signing out…" : "Sign out"}
      </button>
      {failed ? (
        <span role="alert" className="ml-2 text-sm text-danger">
          Couldn’t sign out. Try again.
        </span>
      ) : null}
    </>
  );
}

/** Second sign-in step: a code from the authenticator app, or a one-time backup code. */
export function TwoFactorForm({ next }: { next: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"totp" | "backup">("totp");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const codeId = useId();
  return (
    <FormShell
      submit="Verify and sign in"
      error={error}
      busy={busy}
      onSubmit={async (d) => {
        setBusy(true);
        setError(null);
        const code = str(d, "code").replace(/\s+/g, "");
        // Never "trust this device": every password sign-in asks for the second step again.
        const { error } = mode === "totp" ? await authClient.twoFactor.verifyTotp({ code }) : await authClient.twoFactor.verifyBackupCode({ code });
        if (error) {
          setError(authErrorMessage(error));
          setBusy(false);
          return;
        }
        router.replace(next);
        router.refresh();
      }}
    >
      <div>
        <label htmlFor={codeId} className="mb-1 block text-sm font-medium">
          {mode === "totp" ? "6-digit code from your authenticator app" : "One of your backup codes"}
        </label>
        <input
          id={codeId}
          key={mode}
          name="code"
          required
          autoFocus
          autoComplete="one-time-code"
          inputMode={mode === "totp" ? "numeric" : "text"}
          pattern={mode === "totp" ? "[0-9 ]{6,7}" : undefined}
          maxLength={mode === "totp" ? 7 : 32}
          className="field tracking-widest"
          data-testid="two-factor-code"
        />
      </div>
      <button type="button" onClick={() => { setMode(mode === "totp" ? "backup" : "totp"); setError(null); }} className="-mt-2 justify-self-start text-sm text-ink-soft underline-offset-2 hover:underline">
        {mode === "totp" ? "Use a backup code instead" : "Use my authenticator app instead"}
      </button>
    </FormShell>
  );
}

/** Sign in with a passkey or security key. The device checks your PIN, fingerprint or face; nothing biometric is sent to us. */
export function PasskeySignInButton({ next }: { next: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="grid gap-2">
      <button
        type="button"
        className="btn btn-secondary w-full"
        disabled={busy}
        data-testid="passkey-sign-in"
        onClick={async () => {
          setBusy(true);
          setError(null);
          const res = await authClient.signIn.passkey();
          if (res?.error) {
            setError(res.error.message?.includes("cancel") ? "Passkey sign-in was cancelled." : "That passkey didn’t work here. Use your email and password instead.");
            setBusy(false);
            return;
          }
          router.replace(next);
          router.refresh();
        }}
      >
        {busy ? "Waiting for your device…" : "Sign in with a passkey or security key"}
      </button>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
