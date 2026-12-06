# Architecture & implementation plan

Working title: **Lantern & Leaf**, an immersive seasonal library and ebook store.
The name, colours and copy are set in `src/config/site.ts`, so you can rebrand without
touching components.

## 0. What was in the repository

The Git repository already contained an unrelated Python project (Free Claude Code, an LLM proxy).
To avoid overwriting it, the library lives in its own self-contained folder, `library/`, with its
own `package.json`, lockfile, tests and docs. Nothing outside `library/` was changed.

## 1. Stack and why

| Concern | Choice | Reason |
| --- | --- | --- |
| Framework | **Next.js 16 (App Router) + React 19 + TypeScript** | One codebase for SSR pages, server-only route handlers (content delivery, webhooks) and the client-side 3D scene. Cache Components is **off**: nearly every page depends on the session or entitlements, and the classic dynamic model is easier to reason about for authorization. |
| Database | **PostgreSQL** via **Drizzle ORM** + `pg` | Relational data (orders, entitlements, subscriptions). Drizzle is typed and has no binary engine or codegen step. SQL migrations are committed. |
| Auth | **Better Auth 1.7** (Drizzle adapter, database sessions, email + password with confirmation) with our Argon2id hashing | See §9. Nothing outside `server/auth/viewer.ts` (`getCurrentUser()` / `getCurrentUserId()`) reads the session, so content delivery and access rules are unchanged by the auth library. |
| Validation | **zod** | Every route handler, server action and upload is validated. |
| 3D | **three + @react-three/fiber + drei** | A real, navigable scene. Geometry is procedural (instanced shelves and books, no heavy GLTF) so the first load stays small. Lazy-loaded, client-only. |
| Audio | **Web Audio API, procedurally synthesised** soundscapes (rain, wind, thunder, birds, water, leaves, crickets) | No licensing risk and no download weight. Admins can upload licensed recordings per season and layer to replace any synthesised layer. |
| EPUB | **Server-side parsing** (`jszip`, `fast-xml-parser`, `htmlparser2`) + **Readium ts-toolkit** (`@readium/navigator`, `@readium/shared`) in the browser | The full `.epub` never reaches the browser. The server publishes a per-viewer Readium Web Publication Manifest that lists only readable chapters; each chapter, image and stylesheet is fetched and authorised individually. Readium is actively maintained (2.x releases through 2026), does pagination/scrolling, ReadiumCSS typography and keyboard handling, and works from a manifest + HTTP fetcher, which is exactly this model. epub.js was rejected: last release 2020 and it expects the whole package client-side. |
| PDF | **pdf-lib** on the server (builds preview-only PDFs from page ranges), **PDF.js 6** (`pdfjs-dist`) in the browser | Visitors receive a *different file* that only contains preview pages. Entitled readers stream the full PDF through an authenticated route, never a public URL. |
| Storage | `StorageDriver` interface: **local private disk** (dev) and **S3-compatible** (Cloudflare R2, AWS S3, Backblaze B2) for production | Ebook files are never under `public/`. Covers are served through an image route. |
| Payments | `PaymentProvider` interface: **Sandbox** (dev only, clearly labelled, refuses to run in production), **Stripe** adapter planned for Stage 8 *after the owner confirms availability*. Paddle and Lemon Squeezy are alternatives. | Webhook-driven fulfilment with idempotency. Books unlock only from a verified provider event. |
| Tests | **vitest** (domain logic, content pipeline, route authorisation against a real test database), **Playwright** browser tests for the detail page and readers | |

## 2. Module boundaries

```
src/
  app/                 Next.js routes (thin: parse input → call server/domain → render)
  config/              site name, brand, feature flags
  domain/              PURE logic, no I/O. Fully unit-tested.
    entitlements.ts    who may read/download what, and why
    preview.ts         percentage / chapter / manual preview boundaries
    seasons/           season configs + automatic schedule resolution
  server/              server-only modules (import 'server-only')
    db/                Drizzle schema, client, migrations, seed
    auth/              passwords, sessions, current user, guards
    storage/           StorageDriver (local | s3)
    content/           EPUB/PDF ingestion, manifests, chapter & page delivery
    payments/          PaymentProvider (sandbox | stripe), webhook handling
    catalog/           book queries for store, details, collections
    rate-limit.ts
  features/            client-side feature modules
    library3d/         R3F scene, shelves, weather particles, 2D fallback
    seasons/           season state, settings panel, transitions
    audio/             audio engine + persistent control panel
    reader/            EPUB chapter reader, PDF reader, toolbar, bookmarks
  components/          shared accessible UI primitives
```

The seasonal system (`domain/seasons`, `features/seasons`, `features/library3d`, `features/audio`)
does not import from the store, reader or server. The store and reader work fully without it.

## 3. Content protection model and reader design

### Ingestion (`server/content/epub.ts`, `pdf.ts`)

- EPUB: `mimetype` and `META-INF/container.xml` must be valid; the OPF manifest and spine are
  parsed (XML entities off, DOCTYPE stripped). Limits: 5,000 entries, 64 MB per entry, 400 MB
  total (checked against declared sizes before decompressing). Every href is resolved with
  traversal and scheme checks.
- A stored **manifest** records each spine document's *blocks* (top-level children of the
  content root, after descending through single wrapper `div`/`section` elements) and their text
  lengths, the TOC (EPUB 3 nav or NCX), and for every image/stylesheet the first block that uses it.
- PDF: must start with `%PDF-` and parse with pdf-lib; encrypted files are refused. The outline
  is read into a page-based TOC.

### Delivery (`app/api/read/[bookId]/…`, `server/content/delivery.ts`)

Every request resolves the viewer **on the server** (`getCurrentUserId()`), is rate limited
(Postgres fixed window, 300 req/min per client), loads the book and computes access with
`domain/entitlements`. Drafts, unknown ids and malformed ids all answer **404**.

| Route | Serves |
| --- | --- |
| `epub/manifest.json` | Readium manifest for *this viewer*: readable chapters only, then a synthetic `preview-end.xhtml` for previews. Locked chapters are absent. |
| `epub/positions.json` | Position list for the same reading order. |
| `epub/res/<zip path>` | One resource. Full chapters; the boundary chapter **truncated on the server** at the exact block, with a visible "The free preview ends here." marker; images/styles only when their first use is readable; fonts with chapter 0; anything not declared in the OPF, the OPF itself, nav and NCX → 404; locked → 403. Chapters are sanitised (scripts, handlers, forms, iframes, remote resources and `javascript:` URLs removed; CSS `@import`/remote `url()` removed). Links into locked chapters are disabled. |
| `epub/search?q=` | Search over readable text only. |
| `pdf` | Full access: the original file. Otherwise a **separate preview PDF** (pages 1..N copied into a new document by pdf-lib, annotations removed) generated once per (checksum, N) and kept in private storage. |
| `info` | TOC with locked flags, preview share, page counts, for the reader UI. |
| `/api/me/progress`, `/api/me/bookmarks` | Account sync for signed-in readers (401 otherwise). Same-origin check on writes. |

All of these respond `Cache-Control: private, no-store`, `Vary: Cookie`, `nosniff`,
`Cross-Origin-Resource-Policy: same-origin` and a `sandbox` CSP so a chapter opened directly
renders inert. Unauthenticated visitors keep progress and bookmarks in `localStorage`.

### Reader (`features/reader/`)

`/read/[slug]?format=epub|pdf` renders `ReaderShell` (toolbar, contents, search, bookmarks,
display settings, progress bar, preview-boundary panel) around `EpubView` (Readium
`EpubNavigator`) or `PdfView` (PDF.js canvas + text layer, one page at a time, "fit page" zoom).
Themes: paper, sepia, night. EPUB typography: size, typeface, line spacing, paginated or scrolled.
Keyboard: ←/→ and PageUp/PageDown turn pages (inside and outside the book frame), Esc closes
panels and returns focus. Opening the reader pauses automatic season changes and lowers ambience.

### Limitations (stated plainly)

- **This is not DRM.** Anyone who may read a chapter receives it as HTML and can copy, save or
  script it. Chapter-by-chapter delivery only keeps *unauthorised* content off the wire and off
  public URLs.
- Readium renders chapters in **same-origin blob iframes with scripts allowed** (Chrome warns
  about `allow-scripts` + `allow-same-origin`). Server-side sanitising is therefore the real
  defence against hostile EPUB content; only upload books you trust, and keep the sanitiser tested.
- Preview granularity is the **block** (usually a paragraph). A percentage boundary rounds to
  the end of a block, so the visible share can differ from the setting by up to one paragraph.
  Very large single blocks (a whole chapter in one `div` without wrappers we recognise) make
  coarse boundaries.
- A preview chapter's images are gated by first use. An image first used in a free chapter is
  readable even if it appears again later in the book.
- Fixed-layout EPUBs, media overlays and right-to-left page progression are not tested.
- Positions are estimates (about one per 1,024 characters), so percentages are approximate.
- PDF search runs in the browser over the delivered (already preview-only) file.
- The in-memory EPUB cache is per server instance; on serverless hosts each cold start re-reads the file.
- The rate limiter keys anonymous clients by `x-forwarded-for`. That's trustworthy on Vercel;
  behind other proxies, make sure the header is overwritten by the proxy.

## 4. Entitlement rules

- Purchase → permanent `entitlements` row (`source = purchase`). Never removed by subscription changes.
- Subscription → access while `status ∈ {active, trialing}`, or `past_due` within a grace window,
  **and** `now < currentPeriodEnd`, **and** the book is included in the plan.
- Admins can read anything, including unpublished books, for preview.
- Download allowed if the book permits that format **and** (it was purchased, or the plan allows downloads).
- Everything else → preview only.

## 5. Payments: provider selection (needs the owner's input)

| Provider | Model | Digital ebooks | Subscriptions | Tax handling | Notes |
| --- | --- | --- | --- | --- | --- |
| **Stripe** | You are the merchant | Yes | Yes (Billing) | Stripe Tax collects; **you** register and file (EU VAT OSS, UK VAT, US states…) | Many countries; business verification (KYC) and bank account required |
| **Paddle** | Merchant of Record | Yes (ebooks are allowed) | Yes | Paddle collects and remits VAT/sales tax | Application review; higher fees; simplest tax compliance |
| **Lemon Squeezy** (Stripe-owned) | Merchant of Record | Yes | Yes | Handled | Check current onboarding status in your country |
| PayPal | Merchant | Yes | Yes | You | Good as an additional option |

**Recommendation:** if you sell worldwide as a small publisher, a Merchant of Record (Paddle or
Lemon Squeezy) removes most VAT and sales-tax work. If you already have tax registration and
want the lowest fees, use Stripe. The code keeps the provider behind an interface, so either works.

## 6. Owner decisions so far, and what is still open

Decided (provisional):

- **Business status:** an individual in Morocco, no registered company yet. Payments stay
  **pending and provider-agnostic**: no live payments and no provider-specific checkout until
  legal status, age requirements and provider eligibility are confirmed. The UI says checkout
  isn't open yet; there are no fake buy buttons.
- **Email:** Resend (`RESEND_API_KEY` in the environment only).
- **Hosting:** Vercel for the app, Supabase for PostgreSQL and **private** book-file storage.
  Nothing is deployed or created without the owner's approval. Vercel's filesystem is not
  persistent, so production needs a Supabase Storage driver (planned for Stage 9).

Still open:

1. Payment provider eligibility for an individual in Morocco (blocks Stages 7–8 going live).
2. Policies: refund policy, terms of sale, privacy policy.
3. Brand, logo, real book files and covers (sample files are generated by `npm run db:seed-files`).
4. Licensed audio recordings, if wanted.

## 7. Services that need accounts or paid plans

- Payment provider (free to set up; per-transaction fees).
- Email provider (free tiers exist).
- Object storage (R2 has a free tier and no egress fees).
- Managed Postgres (free tiers exist).
- **Not required:** no paid 3D assets, no paid audio, no paid APIs. The 3D and audio are generated in code.

## 8. Stages

1. Architecture, visual foundation, schema, migrations, seed, domain logic and tests.
2. Homepage, bookstore (search, filters, sort), initial 3D library and 2D fallback.
3. Four seasons: config, particles, lighting, transitions, settings panel, audio engine and panel.
4. Book details and reader: EPUB chapter reader, PDF reader, TOC, search, bookmarks, progress, themes.
5. Auth (register, login, logout, reset), account settings, personal library.
6. Admin: books, uploads, metadata, pricing, previews, collections, orders, subscriptions, seasons, audio, analytics.
7. Purchases and subscription entitlements (domain + server), sandbox checkout.
8. Real payment provider after the owner confirms which one is available.
9. Operations: private object storage, Docker image, health check, error alerts, backups
   and restore drill, bot protection, receipts and discount codes (built; deployment itself
   waits for the owner's accounts and approval).

## 9. Authentication: recommendation for Stage 5

The Stage 1 plan was a hand-written session module. On review, **Better Auth** (actively
maintained, first-class Drizzle adapter, database sessions, rate limiting, email verification
and password-reset flows, CSRF protection) is the better choice: less security-critical code to
own, with the same database-session model.

Migration implications (nothing has been changed yet):

- No users or sessions exist outside development, so there is no data to migrate.
- Better Auth brings its own `session`, `account` and `verification` tables; our unused
  `sessions` and `password_reset_tokens` tables would be dropped in a migration, and `users`
  mapped to its user model (uuid ids, `role` as an additional field, `hemisphere` kept).
- Passwords: keep Argon2id by plugging our `hashPassword`/`verifyPassword` into its custom
  hash hooks; the seeded admin keeps working.
- Code impact is limited to `server/auth/viewer.ts` (`getCurrentUserId()`), the auth route
  handler and the sign-in pages. Content delivery, entitlements and tests do not change.
- Risk: a third-party dependency in the auth path; pin the version and follow its security advisories.

### Stage 5 migration plan (approved; written before implementation)

Current state reviewed: `getCurrentUserId()` returned `null` for everyone; `sessions` and
`password_reset_tokens` were never used; `users.password_hash` held only the seeded admin's
Argon2id hash; content routes, `/api/me/*` and the reader call `getCurrentUserId()` and
nothing else.

1. **Library:** `better-auth` 1.7.x with the Drizzle adapter (Postgres), email + password only.
   Telemetry disabled. No external service is contacted.
2. **Schema migration** (one SQL migration):
   - `users`: drop `password_hash` and `email_verified_at`; add `email_verified boolean` and
     `image text`. Keep uuid ids (`advanced.database.generateId: "uuid"`), `role`, `hemisphere`.
   - Drop `sessions` and `password_reset_tokens`.
   - Add `auth_sessions`, `auth_accounts` (holds the credential password hash),
     `auth_verifications` (reset and email-verification tokens) and `auth_rate_limits`.
3. **Passwords:** Better Auth's `password.hash/verify` hooks call our existing Argon2id
   functions; minimum 10 characters, maximum 128.
4. **Roles:** `role` is a Better Auth additional field with `input: false`, so sign-up and
   profile updates can never set it. Admin is assigned only by the seed (and later the admin UI).
   *Superseded in Stage 6: the seed no longer creates admins; see “Administrator provisioning”.*
5. **Sessions:** database sessions (30 days, refreshed daily), no cookie cache, so sign-out
   and revocation take effect on the next request. Cookies are `HttpOnly`, `SameSite=Lax`, and
   `Secure` over HTTPS.
6. **Viewer seam:** `getCurrentUserId()` now asks Better Auth for the session from the request
   headers. Content routes, entitlement rules and preview logic are unchanged.
7. **Password reset:** Better Auth's token flow (1 hour, single use), all sessions revoked on
   reset. Emails go through `server/email` with drivers `log` (development: prints the link),
   `memory` (tests) and `resend` (production, API key from the environment only).
8. **Rate limiting:** Better Auth's limiter with database storage, stricter rules on sign-in,
   sign-up and password reset.
9. **Seed:** the admin is created as a user plus a `credential` account row with an Argon2id hash.
10. **Data:** only development data exists, so nothing needs to be preserved; re-run
    `npm run db:migrate && npm run db:seed` after pulling.

### Stage 5 as built

Everything in the plan above was implemented, with these decisions made along the way:

- **Email confirmation is required** before an account can sign in. Purchases will attach to
  accounts, so an account must belong to whoever controls the mailbox; it also means sign-up
  gives the same answer for new and existing addresses (the existing owner gets an email
  instead), so the form can't be used to discover who has an account.
- **Better Auth endpoints that are switched off:** `/update-user` (profile changes go through
  validated server actions that can only set name and hemisphere), `/change-email` and
  `/delete-user` (both need a support process because purchases are tied to the account).
- **Origin/CSRF checks are forced on** (`disableOriginCheck: false`), because Better Auth skips
  them under `NODE_ENV=test` by default; tests therefore exercise the production behaviour.
- **Cookies:** `ll.session_token`, `HttpOnly`, `SameSite=Lax`, `Path=/`, signed with
  `BETTER_AUTH_SECRET`, `Secure` whenever `BETTER_AUTH_URL` is https. A public production
  deployment with a non-https URL refuses to start; Better Auth refuses to start in production
  without a secret.
- **Rate limits** (Better Auth, stored in `auth_rate_limits`, keyed by client IP from
  `X-Forwarded-For`): sign-in 10/min, sign-up 10/hour, password-reset requests 5/15 min,
  resets 10/15 min, confirmation re-sends 5/15 min, password changes 10/15 min, everything
  else 100/min.
- **Email drivers:** `resend` (production; HTTP API, key from the environment), `log` (dev
  console), `file` (browser tests), `memory` (integration tests). The non-sending drivers
  refuse to run when `NODE_ENV=production` and `APP_URL` is not localhost.
- **Seed:** created the admin as a confirmed user with a `credential` account. *Removed before
  Stage 6: a seeded admin with a configured password was a predictable-credential risk; see
  “Administrator provisioning”.*
- **Viewer seam:** `getCurrentUser(req?)` returns `{ id, email, name, role, hemisphere,
  sessionId }` or `null`. Route handlers pass their `Request`; pages and server actions call it
  without arguments. Unconfirmed users are never treated as viewers.
- **Reader sync:** signed-in readers' bookmarks are stored only in the account; position is
  saved to the account (debounced, flushed on page hide) and also kept locally, and the reader
  starts from whichever is newer.

### Remaining security limitations (Stage 5)

- No two-factor authentication or passkeys yet (Better Auth plugins exist; not enabled).
- No breached-password check (e.g. Have I Been Pwned range API); only the 10-character minimum.
- Rate limits are per IP. On Vercel `X-Forwarded-For` is set by the platform; behind another
  proxy it must be overwritten by that proxy, or limits can be dodged by spoofing the header.
  There is no per-account lockout, so a distributed attack on one account is limited only by
  the per-IP limits and password strength.
- Email changes and account deletion are not self-service yet.
- Emails are only actually delivered once a Resend account and verified sending domain exist
  (owner action; not created).
- Sessions last 30 days (refreshed daily). Sign-out and revocation take effect immediately
  because every request checks the session table.


## 10. Stage 6: admin dashboard (as built)

### Administrator provisioning

- **No fixed or default admin credentials.** The seed creates no accounts; `ADMIN_EMAIL` and
  `SEED_ADMIN_PASSWORD` were removed from `.env.example`. A production server with
  `SEED_ADMIN_PASSWORD` set refuses to serve.
- **Only `npm run admin -- grant|revoke <email>`** (`scripts/admin.ts` →
  `server/admin/provisioning.ts`) changes a role. The person must already have signed up and
  confirmed their email, so no password ever passes through the tool. It refuses a non-local
  database unless `--host=<host>` repeats it, refuses to remove the last administrator unless
  `--allow-last` is given, and writes an audit entry (`actor: cli:<os user>`).
- **Database guard** (`drizzle/0004_role_guard.sql`): the `users_role_guard` trigger rejects
  inserting a non-reader or changing `users.role` unless the transaction has set
  `app.role_change = 'allowed'`, which only the provisioning function does. Better Auth's
  `role` field is `input: false`, no route or server action imports the provisioning module
  (checked by a test), and the admin UI has no role control. The trigger protects against
  application bugs; it is not a defence against someone who already holds the database
  credentials, who could equally run the provisioning command.

### Authorisation

Every admin surface checks the role on the server, on every request, from the database
session (`server/admin/guard.ts`):

- Pages: `app/admin/layout.tsx` and each page call `requireAdminPage()`. Signed-out visitors
  are redirected to sign-in; signed-in non-admins get a 404, so the dashboard's existence
  isn't confirmed.
- Server actions (`app/admin/actions.ts`): each calls `requireAdminAction()` before parsing input.
- Route handlers (`app/api/admin/…`): `requireAdminRequest()` returns 403 for a cross-site
  write (Origin check), 401 when signed out, 404 for non-admins.
- The header's “Admin” link is a convenience only; tests call every action and route directly
  as anonymous users and readers.

### Books and files

- Status: any of draft, published and archived can move to the others. Publishing requires a
  short description and a validated EPUB or PDF. Unpublishing (back to draft) is refused while
  readers have active access to the book; archiving removes it from the store but keeps it in
  their libraries. Only drafts with no access records and no orders can be deleted. The slug is fixed
  once a book has been published.
- Drafts are invisible to the public store, book pages, covers and the reader API (404);
  admins can open them in the reader.
- Uploads go to `POST /api/admin/books/[id]/files?format=epub|pdf` (multipart). The file is
  checked by magic bytes and then by the same `openEpub`/`openPdf` + manifest builders the reader
  uses (encrypted, DRM-protected, malformed or unsafe files are rejected with a specific
  message), hashed (SHA-256), and stored privately under a random key. The database row is
  swapped in a transaction and the old object deleted afterwards. Files are only ever served
  through the authorised reader routes; there is no public URL for an original EPUB or PDF.
- Limits: book files 100 MB, covers 5 MB (PNG, JPEG or WebP, checked by content). A
  `Content-Length` over the limit is refused with 413 before the body is read.
- Free preview: percentage, number of chapters or an exact place (EPUB), and a page count for
  PDFs; validated against the uploaded file's manifest and summarised in plain language.
  Delivery enforces it on every request (unchanged from Stage 4).

### Readers, access and memberships

- Readers list (paged, search by name or email) and detail: account basics, confirmation
  status, active sessions, books they have access to, memberships, saved-book count. No passwords or tokens are shown.
- Book access: admins can grant a published book to a reader, revoke and restore grants.
- Memberships: admins can add a **manual** membership (provider `manual`, a chosen plan and end
  date) and end it. Membership plans can be edited. Nothing contacts a payment provider and no
  order is created; this is for comps and testing until Stage 7.

### Activity log

`admin_audit_log` records who did what, to which object, a small JSON summary of the change
and the client IP, written in the same transaction as the change (so a failed change leaves no
entry and a logged change always happened). Shown at `/admin/audit` and on each book page.

### Stage 6 limitations

- **Upload size on Vercel:** function request bodies are limited to 4.5 MB by default, so
  larger EPUB/PDF uploads need direct-to-storage uploads (planned with S3/R2 in Stage 9).
  Local storage (`STORAGE_DIR`) is not persistent on Vercel; production needs object storage.
- Replacing a book's file can invalidate readers' saved positions and bookmarks for that book
  (the locator may no longer exist); readers then start from the beginning.
- The EPUB/PDF download flags are recorded but downloads are not built yet.
- Seasons, audio and collections management, orders and analytics from the Stage 6 line of the
  plan are not in this stage's request and remain to be done (collections can still be edited
  in the seed).
- There is no in-app role management by design; the audit log is append-only by convention
  (the application never updates or deletes it) but not enforced by a database permission.
- A production instance that fails its configuration check stays up and returns 500 for every
  request (Next.js behaviour when instrumentation throws), rather than exiting.

## 11. Stage 7: purchases, memberships and downloads (design written before implementation; as built below)

Approved scope: single-book purchases, memberships, downloads, admin orders/memberships,
sandbox refunds and sales totals. **No real payment provider, no live payments, no real
credentials.** The only payment implementation is a local test sandbox.

### Payment layer (replaceable for Stage 8)

`src/server/payments/` holds a `PaymentProvider` interface:

- `createBookCheckout(order)` / `createMembershipCheckout(subscription)` → a URL to send the
  reader to, and the provider's reference for the checkout.
- `cancelMembershipAtPeriodEnd(subscription)`, `refundOrder(order)`: *requests* to the provider.
  They change nothing in our database themselves.
- `verifyWebhook(request)` → provider-neutral events, or a rejection.

Provider-neutral events (`checkout.paid`, `checkout.failed`, `checkout.canceled`,
`order.refunded`, `membership.activated`, `membership.renewed`, `membership.payment_failed`,
`membership.cancel_scheduled`, `membership.ended`) are applied by one provider-independent
processor (`server/payments/process.ts`). **That processor is the only code that can mark an
order paid or refunded, create a purchase entitlement, or activate, extend or end a paid
membership.** A Stage 8 provider adds an adapter and a webhook route; the processor,
entitlement rules and UI stay unchanged.

`PAYMENTS_PROVIDER` selects the adapter: unset or `none` (default: no buy buttons, every
checkout endpoint refuses, the UI keeps “Checkout isn’t open yet”) or `sandbox`.

### Sandbox event signing

- **Secret:** `SANDBOX_WEBHOOK_SECRET`, at least 32 random characters, from the environment
  only (never committed; `.env.example` has an empty entry). Tests and browser tests generate
  a fresh random secret per run. Without it, the sandbox refuses to enable.
- **Envelope:** the JSON event body `{ id, type, created, data }`, where `id` is a random
  `evt_sbx_<uuid>`, `created` is a Unix time, and `data` names the order or membership plus the
  amount and currency.
- **Signature header:** `Sandbox-Signature: t=<unix seconds>,v1=<hex>` where
  `v1 = HMAC-SHA256(secret, "<t>.<raw request body>")`. This is the same construction Stripe
  uses, so the verification path is realistic.
- **Verification** (`POST /api/payments/webhook/sandbox`, and the in-process delivery below):
  1. The raw body is read once, before any JSON parsing.
  2. The header is parsed; `t` must be within 5 minutes of the server clock.
  3. The HMAC is recomputed and compared with `crypto.timingSafeEqual`. A missing, malformed,
     expired or wrong signature → **400**, and nothing is recorded or changed.
  4. **Replay protection:** the event id is inserted into `payment_events` (unique on
     provider + event id) in the same transaction that applies the event. A repeated id changes
     nothing and answers 200 (“already processed”).
  5. **Consistency checks:** the order or membership must exist, belong to this provider, be in
     a state that allows the transition, and the event's amount and currency must equal what we
     recorded at checkout. A failed check records the event as `rejected` with the reason and
     changes nothing else.
- **Who emits events:** the sandbox checkout page's “Simulate successful payment / failed
  payment / cancel” buttons, and the sandbox membership controls (renewal, failed renewal,
  period end), call server actions. Each action checks that the signed-in reader owns that
  checkout or membership, then the sandbox adapter builds the event, signs it with the secret
  and delivers it **through the same webhook handler function the HTTP route uses** (a real
  `Request` with the raw body and signature header). There is no second, unsigned path.
- **The return page never unlocks anything.** `/checkout/return` only reads the order or
  membership status from the database and says “confirmed”, “waiting”, “failed” or
  “cancelled”.
- **Database guard** (defence in depth, like the role guard): a trigger rejects setting an
  order to `paid` or `refunded`, or activating, extending or reviving a non-manual
  membership, unless the transaction has set `app.payment_event = 'processing'`. Only the
  event processor sets it. No admin screen or action can mark anything paid. Manual
  memberships from Stage 6 (provider `manual`) are complimentary grants with no payment and are
  shown as such.

### How the sandbox is kept local-only

The sandbox is enabled only when **all** of these hold (`sandboxStatus()` in
`server/payments/config.ts`, checked on every checkout, simulate and webhook request):

1. `PAYMENTS_PROVIDER=sandbox`.
2. `SANDBOX_WEBHOOK_SECRET` is set (32+ characters).
3. `APP_URL` and `BETTER_AUTH_URL` are both local (`localhost`, `127.0.0.1`, `::1`).
4. The `VERCEL` environment variable is not set (it is present on every Vercel deployment).
5. The request itself arrived for a local host name (the `Host` header). This stops a local
   server exposed through a tunnel or proxy from offering test checkout publicly.

Otherwise every sandbox route answers 404, and checkout buttons aren't rendered. In addition,
the production startup check refuses `PAYMENTS_PROVIDER=sandbox`, and any unknown value, on a
public deployment, so such a server serves nothing. `NODE_ENV=production` on localhost (the
browser tests run the production build) is allowed, because rules 3–5 still confine it to this
machine.

### Other rules decided for Stage 7

- **Free books (price 0):** readable in full online by anyone, without an account. No
  purchase or entitlement row is created. Downloads need sign-in and the book's download
  settings. Archived free books are not readable (they are withdrawn from the store).
- **Purchases:** one book per order, sign-in required. Refused for drafts, archived or
  unpurchasable books, free books, and books the reader already owns. A second click reuses
  the reader's pending order. Pending orders expire after 30 minutes. The price is captured
  in the order when it is created.
- **Memberships:** at most one live membership per reader. Membership checkout creates an
  `incomplete` membership that grants nothing until `membership.activated`. The sandbox
  period follows the plan's interval. Cancelling sets “cancel at period end”; access continues
  until the period ends. A failed renewal gives the existing 3-day grace period.
- **Refunds (admin, sandbox orders only):** the admin action asks the provider to refund,
  is written to the admin activity log, and the resulting `order.refunded` event revokes the
  purchase entitlement. The refund screen shows how many times the reader downloaded the book,
  because **a downloaded copy cannot be revoked remotely**; the refund policy (owner action,
  still open) must say so.
- **Downloads:** `GET /api/read/[bookId]/download?format=epub|pdf`. Each request is
  authorised with the signed-in session and `canDownload` (book's download settings, purchase,
  grant, membership that allows downloads, or a free book). It is rate limited, streams the
  private original with `Content-Disposition: attachment`, `Cache-Control: private, no-store`,
  and records a `downloads` row. There is no stored or shareable link: the authorisation is
  the session cookie plus the check on that request, which is stricter than a time-limited link.

### Stage 7 as built

- **Code:** `server/payments/` (`provider.ts` interface, `sandbox.ts`, `signing.ts`,
  `events.ts`, `process.ts` the only code that grants paid state, `webhook.ts`,
  `checkout.ts`, `config.ts`, `registry.ts`), the webhook route
  `app/api/payments/webhook/[provider]`, the download route
  `app/api/read/[bookId]/download`, reader pages under `app/(site)/checkout/` and
  `app/(site)/account/purchases`, and admin pages `admin/orders`, `admin/memberships/[id]`,
  with `server/admin/commerce.ts`.
- **Database:** migration `0005_commerce` (order expiry and refund time, membership price,
  payment-event outcome and links) and `0006_payment_guard` (triggers). Outside a transaction
  that sets `app.payment_event`, the database refuses: creating an order that isn't pending,
  marking one paid or refunded, changing a paid or refunded order, creating, re-activating or
  re-pointing a purchase entitlement, and activating, renewing or re-pricing a non-manual
  membership. Only `applyPaymentEvent` sets that flag. Manual (admin-given) memberships and
  grants are unaffected.
- **Admin:** no action marks anything paid (tested: there is no such action, and direct
  writes are refused by the database). The refund action needs the word “refund”, is refused
  for orders that aren't paid and, for sandbox orders, anywhere but the local server. It
  records `order.refunded` or `order.refund_failed` in the activity log, with the number of
  downloads made before the refund. The overview's sales figures come from orders and processed
  payment events; sandbox figures are shown separately and labelled “not income”.
- **Tests:** `tests/integration/payments.test.ts` (17) and `admin-commerce.test.ts` (5),
  domain tests for free books, and `e2e/commerce.spec.ts` (buy, failed payment, download,
  history, admin refund, membership join/renew/cancel/end, forged webhook and unknown
  provider refused). Checkout expiry (30 minutes) is covered by the integration tests only.

### Stage 7 limitations

- **Sandbox only.** No real payment can happen. Stage 8 adds a provider by implementing
  `PaymentProvider` and its webhook verification; nothing else should need to change.
- **Sandbox events are delivered in-process.** A real provider retries webhooks on its own
  schedule; the processor is idempotent (unique event ids), so retries are safe, but
  out-of-order delivery has only been tested for the cases in the integration tests.
- **Downloaded copies can't be taken back.** A refund or a membership ending revokes online
  access and future downloads, not files already saved. **Owner action:** write the refund
  policy, and say this in it, before real payments start.
- **No taxes, invoices, receipts by email, coupons, multi-book orders or currency conversion.**
  Prices are charged in each book's own currency.
- **Pending checkouts expire lazily** (when a reader next starts a checkout), not on a timer.
- **Sales figures** are simple sums per currency; refunds are listed separately and not
  netted out of book sales.
- **Archive/unpublish warning:** the admin status form does not yet say how many members
  would lose access to a book. Readers who bought a book keep reading and downloading it
  after it is archived; nobody new can buy it.

## 12. Stage 8: real providers, account security, launch checks

### Payment providers

- `server/payments/config.ts` reads `PAYMENTS_PROVIDERS` (comma list), `PAYMENTS_MODE`
  (`test`/`live`) and `PAYMENTS_LIVE_APPROVED` on every request. A provider is active only if
  it is listed, has every key (`PROVIDER_ENV`) and — in live mode — the owner's approval flag
  is set. The sandbox is additionally refused in live mode.
- `provider.ts` adds `capabilities` (one-time, subscriptions, currencies, methods) and
  `resumeUrl`. `registry.ts` returns the providers that can take a given purchase on this
  host; `checkout.ts` checks capability and currency before creating an order.
- `paddle.ts`: non-catalog transactions with `custom_data.order_id`/`subscription_id`,
  Paddle.js overlay at `/checkout/paddle?_ptxn=` (the reader must own the pending order),
  signature check with a 30 s tolerance, events mapped to the same internal events as the
  sandbox, refunds via a full-refund adjustment, cancellation at the end of the billing period.
  Memberships store Paddle's subscription id in `subscriptions.provider_subscription_ref`
  (migration 0008; the billing trigger protects it like the other paid fields).
- `paypal.ts`: Orders v2 (one-time only), capture on return, access only after
  `PAYMENT.CAPTURE.COMPLETED` verified by PayPal's API, refunds through the capture.
- Webhooks that are genuine but irrelevant return `200 {outcome:"ignored"}` so providers don't retry.
- The admin refund action now returns “requested” for real providers: access ends when the
  provider's refund webhook arrives.

### Account security

- Better Auth `twoFactor` (TOTP + encrypted backup codes, lockout after 10 failures) and
  `@better-auth/passkey` (user verification required). Session column `second_factor_at`
  records a completed second step; the admin guard requires it. Details in docs/SECURITY.md.
- `security_events` keeps an account-level history; `npm run admin -- reset-2fa` is the
  operator recovery path.

### Launch checks

- `proxy.ts` sets a per-request nonce CSP; `next.config.ts` adds HSTS in production.
- `server/admin/launch.ts` builds the “Before taking real payments” checklist on Admin →
  Settings from the configuration and the catalogue; items only the owner can do are marked
  “You”. It is a checklist, not a launch approval.

## 13. Stage 9: operations, receipts and discount codes (as built)

### Storage
`server/storage/s3.ts` implements the same `StorageDriver` interface as the local driver
against any S3-compatible service (AWS SDK v3): keys are validated before any request,
objects are written with server-side encryption (default AES256) and `private, no-store`,
missing objects read as `null`, and errors are logged without credentials. `scripts/storage-copy.ts`
moves existing files between drivers, verifying each book file's SHA-256. Tested against a
local S3 emulator (moto); the full browser suite also passed with `STORAGE_DRIVER=s3`.

### Hosting and operations
`Dockerfile` (standalone output, non-root, health check, separate `migrate` target),
`/api/health`, `instrumentation.ts` (production config check at start, redacted
`onRequestError` logging and alerts through `server/observability/log.ts`), and
`scripts/backup.sh`, `restore.sh`, `restore-drill.sh`. `server/config/production.ts` now also
refuses non-durable storage. See OPERATIONS.md.

### Bot protection and client IP
`server/http/client-ip.ts` is the single way the visitor's address is read (rate limits,
Better Auth, security events, admin audit). `server/security/captcha.ts` configures Better
Auth's captcha plugin for Turnstile on three endpoints; `features/auth/captcha.tsx` renders the
widget with explicit rendering, and the CSP allows Cloudflare's host only when configured.

### Receipts
`server/payments/notices.ts` turns a processed payment event into one email. `webhook.ts`
calls it only when the event's outcome is `processed` (not duplicates or rejected events),
after the response through `after()`. Delivery isn't durable, by choice (see SECURITY.md).

### Discount codes
Tables `coupons` and `coupon_books`; `orders.coupon_id` and `orders.discount_cents`
(migration 0009). `domain/coupons.ts` holds the pure rules. `startBookCheckout` locks the
coupon row, counts paid orders and open checkouts, writes the reduced total on the order in
the same transaction, and only then calls the provider. Migration 0009 also extends the
`protect_order_payment` trigger: an order's total, discount, currency, coupon and reader can
no longer change after insert, whoever writes.

### Also fixed in this stage
- Zero-decimal currencies (e.g. JPY) were stored ×100 when entered in the admin; amounts are
  now converted per currency, and decimals are refused for those currencies.
- The admin activity log and security events read the visitor's IP through the trusted helper
  instead of the first `x-forwarded-for` entry, which a client can forge.
- Payment "return here" paths now use the same sanitiser as sign-in redirects.
- Receipt HTML: book titles containing `$&`-style patterns could garble the email
  (`String.replace` replacement patterns); subjects are kept on one line.

