"use client";

import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { useEffect, useId, useState, useSyncExternalStore, type FormEvent } from "react";
import { authClient, authErrorMessage } from "@/features/auth/client";

function Alert({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger" data-testid="security-error">
      {text}
    </p>
  );
}

function PasswordInput({ label = "Your password" }: { label?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <input id={id} name="password" type="password" required autoComplete="current-password" maxLength={128} className="field" />
    </div>
  );
}

function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const text = `Lantern & Leaf backup codes\nEach code works once.\n\n${codes.join("\n")}\n`;
  return (
    <div className="grid gap-3 rounded-xl border border-line p-4" data-testid="backup-codes">
      <p className="font-semibold text-ink">Save your backup codes</p>
      <p className="text-sm text-ink-soft">
        If you lose your phone, each of these codes lets you sign in once. Store them somewhere safe and offline (printed, or in your password manager). We can’t
        show them again; you can make a new set at any time.
      </p>
      <ul className="grid grid-cols-2 gap-2 font-mono text-sm sm:grid-cols-3">
        {codes.map((c) => (
          <li key={c} className="rounded bg-paper-deep px-2 py-1 text-center">
            {c}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary" onClick={() => void navigator.clipboard?.writeText(text)}>
          Copy
        </button>
        <a className="btn btn-secondary" download="lantern-and-leaf-backup-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}>
          Download
        </a>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I’ve saved these codes
      </label>
      <button type="button" className="btn btn-primary justify-self-start" disabled={!saved} onClick={onDone}>
        Done
      </button>
    </div>
  );
}

function Qr({ value }: { value: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toString(value, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).then((s) => live && setSvg(s));
    return () => {
      live = false;
    };
  }, [value]);
  if (!svg) return <div className="h-48 w-48 animate-pulse rounded bg-paper-deep" />;
  // The SVG is generated locally from our own otpauth URI; no external service sees the secret.
  return <div role="img" aria-label="QR code to add Lantern & Leaf to your authenticator app" className="h-48 w-48 rounded bg-white p-2" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function TwoFactorManager({ enabled, canDisable, canChange }: { enabled: boolean; canDisable: boolean; canChange: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<"idle" | "scan" | "codes">("idle");
  const [uri, setUri] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const codeId = useId();

  const run = (fn: (d: FormData) => Promise<void>) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn(new FormData(e.currentTarget));
    } finally {
      setBusy(false);
    }
  };

  if (step === "codes") {
    return (
      <BackupCodes
        codes={codes}
        onDone={() => {
          setStep("idle");
          setCodes([]);
          router.refresh();
        }}
      />
    );
  }

  if (step === "scan" && uri) {
    const secret = new URL(uri).searchParams.get("secret") ?? "";
    return (
      <form
        className="grid gap-4"
        data-testid="totp-setup"
        onSubmit={run(async (d) => {
          const { error } = await authClient.twoFactor.verifyTotp({ code: String(d.get("code") ?? "").replace(/\s+/g, "") });
          if (error) return setError(authErrorMessage(error));
          setStep("codes");
        })}
      >
        <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-soft">
          <li>Open your authenticator app and choose to add an account.</li>
          <li>Scan this QR code, or type the setup key by hand.</li>
          <li>Enter the 6-digit code the app shows.</li>
        </ol>
        <div className="flex flex-wrap items-start gap-6">
          <Qr value={uri} />
          <div className="min-w-0 text-sm">
            <p className="font-medium text-ink">Setup key</p>
            <code className="mt-1 block break-all rounded bg-paper-deep px-2 py-1 font-mono" data-testid="totp-secret">
              {secret.replace(/(.{4})/g, "$1 ").trim()}
            </code>
            <p className="mt-2 text-xs text-muted">Time-based, 6 digits, every 30 seconds.</p>
          </div>
        </div>
        <div>
          <label htmlFor={codeId} className="mb-1 block text-sm font-medium">
            Code from the app
          </label>
          <input id={codeId} name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} className="field max-w-40 tracking-widest" data-testid="totp-confirm-code" />
        </div>
        <Alert text={error} />
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Checking…" : "Turn on"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setStep("idle")}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  if (!enabled) {
    return (
      <form
        className="grid max-w-md gap-4"
        data-testid="totp-enable"
        onSubmit={run(async (d) => {
          const { data, error } = await authClient.twoFactor.enable({ password: String(d.get("password") ?? "") });
          if (error || !data || !("totpURI" in data)) return setError(authErrorMessage(error, "We couldn’t start set-up. Please try again."));
          setUri(data.totpURI);
          setCodes(data.backupCodes);
          setStep("scan");
        })}
      >
        <p className="text-sm text-ink" data-testid="totp-status">Status: off</p>
        <PasswordInput label="Confirm your password to set it up" />
        <Alert text={error} />
        <button type="submit" className="btn btn-primary justify-self-start" disabled={busy}>
          {busy ? "Please wait…" : "Set up two-step verification"}
        </button>
      </form>
    );
  }

  return (
    <div className="grid gap-6">
      <p className="text-sm font-medium text-moss" data-testid="totp-status">
        Status: on
      </p>
      {!canChange ? <p className="text-sm text-ink-soft">To change these settings, sign in again with your second step.</p> : null}
      <form
        className="grid max-w-md gap-3"
        onSubmit={run(async (d) => {
          const { data, error } = await authClient.twoFactor.generateBackupCodes({ password: String(d.get("password") ?? "") });
          if (error || !data) return setError(authErrorMessage(error));
          setCodes(data.backupCodes);
          setStep("codes");
        })}
      >
        <p className="font-medium text-ink">New backup codes</p>
        <p className="text-sm text-ink-soft">Makes a fresh set of 10 codes. Your old codes stop working.</p>
        <PasswordInput />
        <button type="submit" className="btn btn-secondary justify-self-start" disabled={busy || !canChange}>
          Make new backup codes
        </button>
      </form>
      {canDisable ? (
        <form
          className="grid max-w-md gap-3"
          onSubmit={run(async (d) => {
            if (!confirmOff) return setConfirmOff(true);
            const { error } = await authClient.twoFactor.disable({ password: String(d.get("password") ?? "") });
            if (error) return setError(authErrorMessage(error));
            setConfirmOff(false);
            router.refresh();
          })}
        >
          <p className="font-medium text-ink">Turn off two-step verification</p>
          <PasswordInput />
          {confirmOff ? <p className="text-sm text-danger">Your account will be protected by your password only. Press the button again to confirm.</p> : null}
          <button type="submit" className="btn btn-secondary justify-self-start" disabled={busy || !canChange}>
            {confirmOff ? "Yes, turn it off" : "Turn off"}
          </button>
        </form>
      ) : null}
      <Alert text={error} />
    </div>
  );
}

const noSubscribe = () => () => {};

type Key = { id: string; name: string; kind: string; added: string };

export function PasskeyManager({ keys, canAdd }: { keys: Key[]; canAdd: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const supported = useSyncExternalStore(
    noSubscribe,
    () => "PublicKeyCredential" in window,
    () => true,
  );
  const nameId = useId();

  async function act(fn: () => Promise<{ error?: { message?: string; code?: string; status?: number } | null } | undefined | void>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (res && res.error) setError(authErrorMessage(res.error, res.error.message?.toLowerCase().includes("cancel") ? "Cancelled on your device." : "That didn’t work. Please try again."));
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      {keys.length === 0 ? (
        <p className="text-sm text-muted" data-testid="passkey-empty">
          No passkeys yet.
        </p>
      ) : (
        <ul className="divide-y divide-line/70" data-testid="passkey-list">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium text-ink">{k.name}</p>
                <p className="text-sm text-muted">
                  {k.kind} · added {k.added}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn btn-secondary min-h-9 px-3 py-1 text-sm"
                  disabled={busy}
                  onClick={() => {
                    const name = window.prompt("New name for this passkey", k.name)?.trim();
                    if (name) void act(() => authClient.passkey.updatePasskey({ id: k.id, name: name.slice(0, 60) }));
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="btn btn-secondary min-h-9 px-3 py-1 text-sm"
                  disabled={busy}
                  aria-label={`Remove ${k.name}`}
                  onClick={() => {
                    if (window.confirm(`Remove “${k.name}”? You won’t be able to sign in with it any more.`)) void act(() => authClient.passkey.deletePasskey({ id: k.id }));
                  }}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!supported ? (
        <p className="text-sm text-ink-soft">This browser doesn’t support passkeys. Your password and two-step verification still work.</p>
      ) : !canAdd ? (
        <p className="text-sm text-ink-soft">To add a passkey, sign in again with your second step first.</p>
      ) : (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get("name") ?? "").trim().slice(0, 60) || "Passkey";
            void act(() => authClient.passkey.addPasskey({ name }));
          }}
        >
          <div>
            <label htmlFor={nameId} className="mb-1 block text-sm font-medium">
              Name (to recognise it later)
            </label>
            <input id={nameId} name="name" maxLength={60} placeholder="e.g. My phone, Spare YubiKey" className="field" />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy} data-testid="passkey-add">
            {busy ? "Waiting for your device…" : "Add a passkey or security key"}
          </button>
        </form>
      )}
      <Alert text={error} />
    </div>
  );
}

export function ReauthenticateNotice({ next }: { next: string }) {
  const router = useRouter();
  return (
    <div role="status" className="mt-6 rounded-xl border border-line p-4" data-testid="reauth-notice">
      <p className="text-sm text-ink-soft">This session didn’t use your second step, so some settings are locked until you sign in again.</p>
      <button
        type="button"
        className="btn btn-secondary mt-3"
        onClick={async () => {
          await authClient.signOut();
          router.replace(`/sign-in?next=${encodeURIComponent(next)}`);
          router.refresh();
        }}
      >
        Sign out and sign in again
      </button>
    </div>
  );
}
