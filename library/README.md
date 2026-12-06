# Lantern & Leaf: seasonal 3D library and ebook store

An immersive, seasonal 3D reading room plus a fast 2D bookstore, a protected ebook
reader, purchases and memberships. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the
architecture, the security model, payment-provider options and the stage plan.

## Preview on Windows (easiest)

Docker Desktop is the only thing to install: see [`PREVIEW-WINDOWS.md`](PREVIEW-WINDOWS.md)
(Arabic, step by step). `setup-windows.ps1` builds and starts the site with its own
PostgreSQL, sample books and demo accounts at http://localhost:3000, reachable from this computer
only, with the test payment sandbox. On any OS with Docker:
`docker compose -f compose.preview.yml up -d --build`, then
`docker compose -f compose.preview.yml exec app node scripts/preview/show.mjs` for the sign-in details.

## Run locally

Requirements: Node 22+, PostgreSQL 14+.

```bash
cp .env.example .env.local          # then edit values
createdb library_dev                # or point DATABASE_URL at any Postgres
npm install
npm run db:migrate                  # apply SQL migrations in drizzle/
npm run db:seed                     # sample catalogue (creates no accounts)
npm run db:seed-files               # dev only: generated sample EPUB/PDF for two seeded books
npm run dev                         # http://localhost:3000
```

Set `BETTER_AUTH_SECRET` in `.env.local` (`openssl rand -base64 32`). With the default
`EMAIL_DRIVER=log`, confirmation and password-reset emails are printed to the dev server's
console: open the link from there to confirm a new account.

Checks: `npm run check` (route types + TypeScript, ESLint, unit and integration tests).
Integration tests need `TEST_DATABASE_URL` (a separate database; migrations are applied
automatically) and are skipped without it.

Browser tests (Playwright, against a production build and the seeded dev database):

```bash
npm run build
npm run test:e2e
```

## Administrators

No administrator account or password exists in the repository, the seed or any default
configuration. To make someone an administrator:

1. They create an account through the normal **Sign up** page and confirm their email.
2. Someone holding the database credentials runs, on a trusted machine:

   ```bash
   npm run admin -- grant owner@example.com     # make an administrator
   npm run admin -- list                        # show administrators
   npm run admin -- revoke someone@example.com  # back to reader (refuses to remove the last admin
                                                #   unless --allow-last is given)
   ```

   For a database that isn't on this machine (e.g. production), add `--host=<database host>`
   to confirm the target. The tool never asks for or stores a password.
3. They sign in as usual; an **Admin** link appears in the header, leading to `/admin`.

The database itself rejects any other change to `users.role` (trigger `users_role_guard`),
and every grant, revoke and admin action is written to the activity log (`/admin/audit`).

**Administrators must use two-step verification.** The admin area opens only for a session
that was completed with an authenticator code, a backup code or a passkey; an administrator
without two-step verification is sent to **Account → Security** to set it up first, and cannot
turn it off. If an administrator loses every second factor, an operator with database access
resets it after verifying their identity out of band (see docs/SECURITY.md):

```bash
npm run admin -- reset-2fa person@example.com            # readers
npm run admin -- reset-2fa person@example.com --admin    # also for an administrator
npm run admin -- reset-2fa person@example.com --passkeys # also remove their passkeys
```

This signs the account out everywhere, emails the account owner and is written to the activity log.

## Test checkout (local payment sandbox)

Payments are off by default (`PAYMENTS_PROVIDERS=none`): book pages say checkout isn't open.
To try purchases and memberships locally, without real money, set these in `.env.local`:

```bash
PAYMENTS_PROVIDERS=sandbox
SANDBOX_WEBHOOK_SECRET=...           # openssl rand -hex 32 (at least 32 characters)
```

The sandbox only runs when `APP_URL` and `BETTER_AUTH_URL` are local addresses, `VERCEL` is
not set and the request arrives on a local host. Anywhere else it is switched off, and a
public production server refuses to serve requests with it. Its checkout page is labelled as a test,
has no card fields, and offers "Simulate successful payment / failed payment / cancel".
Nothing unlocks from that page or the return page: a book or membership unlocks only when
the server processes the signed sandbox event (see ARCHITECTURE §11). The browser tests
enable the sandbox with a fresh random secret on every run.

Paddle and PayPal can be enabled alongside it (`PAYMENTS_PROVIDERS=sandbox,paddle,paypal`)
with their **sandbox** keys; `PAYMENTS_MODE` stays `test`. See docs/PAYMENTS-SETUP.md.

## Production configuration

A public production server refuses to serve requests (every request fails with 500 and the log names the missing settings, never their values) unless `APP_URL` and `BETTER_AUTH_URL` are
https, `BETTER_AUTH_SECRET` has at least 32 characters, `EMAIL_DRIVER=resend` with
`RESEND_API_KEY` and `EMAIL_FROM` set, and `SEED_ADMIN_PASSWORD` is absent. The development
email drivers (`log`, `file`, `memory`) refuse to send in production. If Resend rejects a
message, sign-up fails with a generic error, no session is created and the link is not leaked (tested).
In production the sandbox and unknown provider names are refused; an enabled Paddle or PayPal
must have all its keys; `PAYMENTS_MODE=live` additionally needs `PAYMENTS_LIVE_APPROVED=true`,
which only the owner sets, after the steps in docs/PAYMENTS-SETUP.md. Without it, real
providers stay on their sandbox APIs. Admin → Settings shows a "Before taking real payments"
checklist; passing it does not by itself mean the site is ready to launch.
Production also checks storage (a private S3-compatible bucket, or a local disk you confirm is
persistent and backed up; never local disk on Vercel), the Turnstile keys if set, and that the
alert webhook is https. Hosting, the Docker image, backups and restore, monitoring and
WAF/DDoS protection are described in **docs/OPERATIONS.md**.

## What works today (Stages 1–9)

- **Homepage**: interactive 3D reading room (React Three Fiber) with featured books you can click,
  plus featured books, new releases, collections, popular books and search.
- **Bookstore** (`/store`): search (title, subtitle, description, author), genre, availability
  (buy / membership) and collection filters, sorting by popularity, date, price and title. Works without JavaScript.
- **Four seasons**: winter (snow, rain, soft exterior lightning), spring (petals, pollen,
  butterflies, birds, stream), summer (golden light, pollen, fireflies), autumn (falling leaves, rain).
  Automatic by hemisphere and calendar dates (admin-configurable schedule stored in `site_settings`),
  or chosen manually. 10–20 s cross-fade transitions that can be skipped, are never forced while a
  book is open, and are disabled under reduced motion.
- **Atmosphere panel** (bottom right, on every page): season, hemisphere, calm environment, weather,
  animation, transitions, 3D on/off, graphics quality, ambient sound, mute, volume, soundscape,
  interface sounds, lowering ambience while reading. Preferences are stored in `localStorage`.
- **Audio**: synthesised in the browser with Web Audio (rain, wind, thunder, birds, water,
  leaves, crickets, garden). There are no recordings, so there is nothing to license. It only starts after the
  visitor turns it on. Thunder goes through a limiter with slow attack. Licensed recordings can replace layers (admin, Stage 6).
- **Performance and accessibility**: the 3D bundle is lazy-loaded and rendering pauses off-screen or in
  hidden tabs. Quality tiers adapt to device and frame rate. There is a 2D fallback when WebGL is missing, 3D crashes or the
  visitor turns 3D off. Skip link, focus rings, labelled controls, tested AA colour contrast, and
  photosensitivity limits on lightning (dim, exterior-only, at least 8 s apart; unit-tested).

- **Book detail pages** (`/books/[slug]`): cover, metadata, synopsis, author, exactly how much of
  the book the free preview covers, buying and membership options, download options for
  readers who may download, progress saved in this browser, related books, JSON-LD. Books
  priced at 0 are free: anyone can read all of them online.
- **Reader** (`/read/[slug]?format=epub|pdf`): EPUB with Readium (paginated or scrolling,
  typeface, size, line spacing, paper/sepia/night themes, contents with locked chapters, search,
  bookmarks, remembered position, keyboard) and PDF with PDF.js (page navigation, outline, zoom,
  search, themes). A clear end-of-preview page and panel.
- **Protected delivery**: the server authorises every chapter, image and page request; the full
  EPUB is never sent to the browser and visitors receive a separate preview-only PDF. This is
  access control, not DRM: see "Limitations" in the architecture doc.

- **Accounts** (Better Auth): sign-up with email confirmation, sign-in, sign-out, password reset
  by email (single-use, 1-hour links; all sessions signed out), database sessions in an
  `HttpOnly` cookie, rate limits on every auth endpoint.
- **Account settings** (`/account`): name, season hemisphere, change password, list of signed-in
  devices with sign-out per device or everywhere.
- **My library** (`/library`): continue reading, owned books, membership status, saved books
  ("Save for later" on each book page). Signed-in readers' position and bookmarks are saved to
  their account and follow them across devices.

- **Admin dashboard** (`/admin`, administrators only): overview and library statistics;
  books (create drafts, edit title, subtitle, slug, descriptions, language, price, dates,
  availability flags, cover colours; publish, unpublish, archive, restore; delete drafts);
  secure EPUB/PDF upload with the reader's validation, stored privately; covers (PNG, JPEG,
  WebP); free-preview boundaries (percentage, chapters or exact place, PDF pages) with a live
  summary of what visitors get; contributors and categories; readers and their accounts;
  book-access grants and manual memberships (no payments); membership plans; activity log.
  Admins can open drafts in the reader to check them.

- **Purchases and memberships** (Stage 7, test sandbox only): buy a book or join the
  membership plan through a replaceable payment layer. Unlocks happen only after a signed,
  verified payment event (replays, forgeries, expired signatures and amount mismatches are
  rejected, and the database itself refuses paid state from anywhere else). Membership renewal,
  failed payment with a grace period, cancel at period end, and expiry. Checkout status page,
  purchase and download history (`/account/purchases`), "Your books", "Downloads" and
  "Included in your membership" in My library.
- **Downloads**: EPUB/PDF downloads for readers who own the book (or whose plan allows
  downloads, or the book is free), following each book's download settings, authorised per
  request with the session, rate limited, never cached, and recorded.
- **Admin commerce**: orders and memberships (lists, details, payment events), sandbox
  refunds (logged, and they revoke access), and sales totals with test activity shown apart
  from real income. Admins cannot mark anything as paid.

- **Payment providers** (Stage 8, sandbox/test mode only): Paddle Billing (books and
  monthly memberships; its checkout can offer cards, PayPal, Apple Pay and Google Pay where
  Paddle supports them) and PayPal Checkout (books only). Each is enabled separately; when more
  than one is available the reader chooses. Access is granted only by the provider's signed
  webhook, checked against order, amount and currency, processed once. Refunds and membership
  cancellation go through the provider; access ends when its webhook confirms.
- **Account security** (Stage 8): authenticator-app codes (TOTP, works with Authy, Bitwarden,
  Google Authenticator, 1Password and others), 10 single-use backup codes, passkeys and FIDO2
  security keys (several allowed), a security activity list, and a recovery help page.
  Biometrics never leave the reader's device. Mandatory for administrators.
- **Security headers**: per-request nonce Content-Security-Policy, HSTS in production,
  frame-ancestors none, no `x-powered-by`.

- **Stage 9, operations** (prepared and tested locally; nothing deployed): private
  S3-compatible storage with a copy tool (`npm run storage:copy`), a production Docker image
  and migration job, `/api/health`, redacted JSON error logs with optional webhook alerts,
  backup, restore and restore-drill scripts, Cloudflare Turnstile on sign-up, sign-in and
  password reset, optional breached-password refusal, and trusted client-IP handling for
  rate limits.
- **Receipts**: emails for a purchase, a refund, and membership start, renewal, failed
  payment, scheduled cancellation and end. Each is sent once, after the verified payment
  event, and marked "[TEST]" for test payments.
- **Discount codes** (Admin → Discount codes): a percentage or a fixed amount off single-book
  purchases. Codes can cover all books or chosen ones, with dates, a total use limit and
  "once per reader". The reduced total is fixed on the order and must match the payment
  exactly. Memberships aren't discounted here: a recurring discount has to be set up in the
  payment provider.

## Not built yet

Live payments (need the owner's merchant verification and approval), the actual deployment
(needs the owner's hosting account and approval), invoices with tax details beyond what
Paddle does as merchant of record, retrying receipt emails if the email service is down, and
membership discounts.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run storage:copy -- --from=local --to=s3 [--dry-run]` | Copy private files between storage drivers, verifying checksums |
| `scripts/backup.sh` | Database dump (+ local files), checksums, optional GPG encryption, retention |
| `scripts/restore.sh <dir> --target=<url> --yes` | Verify and restore a backup into a database |
| `scripts/restore-drill.sh` | Back up, restore into a throwaway database, compare, clean up |

## Sample content

All seeded titles, descriptions and the author "Rowan Ellery" are original placeholders.
Replace them with your own books.
