# Security

What protects accounts, the admin area and payments, what depends on the reader's device,
and what is known not to be covered. Code references are to `src/`.

## Passwords and sessions

- Passwords: 10–128 characters, hashed with Argon2id (19 MiB, 2 iterations). Never logged.
- Email confirmation is required before the first sign-in. Sign-up does not reveal whether an
  address is already registered (the owner of that address gets an email instead).
- Password reset: single-use links valid for 1 hour; a reset signs out every session and
  emails the account owner. A reset does **not** remove two-step verification.
- Sessions are database rows referenced by an `HttpOnly`, `SameSite=Lax`, `Secure` (on https)
  cookie, valid 30 days, refreshed daily. Readers can sign out each device or everywhere.
- Rate limits (stored in the database, so they hold across server instances): sign-in 10/min,
  sign-up 10/hour, password-reset request 5/15 min, two-step endpoints 10/min, passkey
  endpoints 20/min, everything else 100/min. Ten wrong two-step codes lock the attempt for
  15 minutes.

## Two-step verification

| Method | How it works | Works where |
| --- | --- | --- |
| Authenticator app (TOTP, RFC 6238, 6 digits, 30 s) | The site shows a QR code (generated in the browser, never sent anywhere) and a setup key. The app stores the secret and shows codes. | Any standard TOTP app: Authy, Bitwarden, Google/Microsoft Authenticator, 1Password, Aegis and others. There is **no** special integration with any of them, and none is needed. |
| Backup codes | 10 single-use codes of 10 characters, stored encrypted, shown once; can be regenerated (old ones stop working). | Anywhere: paper or a password manager. |
| Passkey | WebAuthn credential created by the device or password manager. The site requires user verification (fingerprint, face, PIN or device password). | Depends on the device: recent iOS/macOS, Android, Windows Hello, Chrome/Edge/Firefox/Safari; synced passkeys via iCloud Keychain, Google Password Manager, Bitwarden, 1Password and others. Older browsers show “This browser can't create passkeys”. |
| FIDO2 security key | Same WebAuthn flow with a hardware key (YubiKey, Titan, …). Several keys can be added, so keep a backup key. | Any browser with WebAuthn over USB/NFC/Bluetooth. |

**No biometric data reaches the server.** Fingerprint or face matching happens inside the
device's authenticator; the server receives only a public key and a signed challenge with a
flag saying that the device verified the user. The `passkeys` table stores the public key,
credential id, counter, device type, backup flag, transports, name and creation date.

Passkeys are also a sign-in method on their own (“Sign in with a passkey”) and count as a
completed second step.

### Rules enforced on the server

- A session records whether it was completed with a second factor (`auth_sessions.second_factor_at`),
  set only by the two-step and passkey sign-in endpoints (`server/auth/auth.ts`).
- Adding a passkey requires a session that used a second factor, or — for an account without
  two-step verification — a sign-in within the last hour (`RECENT_SIGN_IN_REQUIRED`).
  Passkey registration never creates a session.
- **Administrators**: every admin page, server action and admin API checks `role = admin`,
  two-step verification enabled **and** a second-factor session (`server/admin/guard.ts`).
  Otherwise pages redirect to `/account/security?required=admin`, actions are refused and
  APIs return 403. Administrators cannot turn two-step verification off
  (`ADMIN_REQUIRES_TWO_FACTOR`). The roles themselves can only change through the operator
  CLI (database trigger `users_role_guard`).
- Readers may turn two-step verification on or off; turning it off needs their password.

### Recovery without bypassing authentication

1. Readers who lose their authenticator sign in with a backup code or a passkey, then set up
   the authenticator again.
2. A forgotten password is reset by email; two-step verification still applies afterwards.
3. If every second factor is lost, there is no self-service bypass (no email or SMS fallback,
   which would make email the weakest link). The reader contacts the site; an operator
   verifies their identity **out of band** (for example from the purchase history or the
   original sign-up email, never on the strength of the request alone) and runs
   `npm run admin -- reset-2fa <email>` on a trusted machine. Administrators need `--admin`.
   The command removes the second factors (and passkeys with `--passkeys`), signs out every
   session, emails the account owner and writes `user.second_factor_reset` to the activity log.
   The reader then signs in with their password and sets up two-step verification again.

The help page `/help/account-recovery` explains this to readers.

### Security activity

Sign-ins (with the method), two-step changes, backup-code use and regeneration, passkeys
added and removed, password changes and resets, and operator resets are recorded in
`security_events` with IP and user agent, and listed on **Account → Security**. Recording never
blocks sign-in. Admin actions are recorded separately in `admin_audit_log` (`/admin/audit`).

## Web protections

- **CSP** (`proxy.ts`): a fresh nonce per request; `script-src 'self' 'nonce-…' blob:
  https://cdn.paddle.com` (no `unsafe-inline`, no `unsafe-eval` outside development);
  `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`;
  Paddle hosts allowed only in `connect-src`, `frame-src` and `img-src`. `blob:` is needed
  because the EPUB reader injects its own scripts and styles into chapter frames.
  `style-src` allows `'unsafe-inline'` (React style attributes and the reader).
- HSTS (2 years, includeSubDomains) in production, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy:
  same-origin-allow-popups` (the Paddle overlay), `Permissions-Policy`, no `x-powered-by`.
- **CSRF**: server actions are POST-only and Next.js checks the Origin header; Better Auth
  checks the origin of every state-changing auth request; cookies are `SameSite=Lax`.
- **XSS**: React escapes output; `dangerouslySetInnerHTML` is used only for the locally
  generated QR-code SVG and for JSON-LD with `<` escaped — never for user content;
  EPUB content is sanitised before it is served (see ARCHITECTURE).
- **SQL injection**: every query goes through Drizzle with parameters; no string-built SQL.
- **Authorisation** is checked on the server for every page, action, API route and file
  request. Nothing relies on hiding a link.
- **Secrets** come only from environment variables; `.env*` files (except `.env.example`)
  are git-ignored. Logs contain status codes and error names, never keys, tokens, card data,
  codes or request bodies.

## Payments

See ARCHITECTURE §11–12 and PAYMENTS-SETUP. In short: only a signed provider webhook can
grant paid access; it is checked for order, amount and currency and processed once; the
database refuses paid state written any other way; the sandbox cannot run on a public server;
live mode needs both `PAYMENTS_MODE=live` and `PAYMENTS_LIVE_APPROVED=true`.

## Known limitations

- **TOTP codes can be reused within their 30-second window** (Better Auth does not keep a
  “last used step”). The rate limit and lockout bound guessing; a stolen code must still be
  used together with the password, within seconds.
- No SMS or email one-time codes (by design).
- No “trust this device” option (never sent by the client) — every sign-in asks for the second step.
- Passkey availability depends on the reader's browser, operating system and password
  manager; the site can only report whether the browser supports WebAuthn.
- `npm audit` reports 4 moderate advisories, all in an old esbuild pulled in by `drizzle-kit`
  (the migration tool). The advisory concerns esbuild's development server, which is not used;
  the fix needs a breaking drizzle-kit upgrade, left for later.
- No WAF, bot protection or DDoS protection: these belong to the hosting setup (Stage 9).
- No independent penetration test has been done.
