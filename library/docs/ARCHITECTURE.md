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
| Auth | Own small module: **Argon2id** password hashes (`@node-rs/argon2`), **opaque random session tokens** stored *hashed* in Postgres, `HttpOnly; Secure; SameSite=Lax` cookie | Few moving parts and easy to audit, with server-side revocation. Reset tokens are single-use, hashed and short-lived. Login and reset are rate limited. Could later be replaced by Better Auth/Auth.js behind the same `getCurrentUser()` data-access layer. |
| Validation | **zod** | Every route handler, server action and upload is validated. |
| 3D | **three + @react-three/fiber + drei** | A real, navigable scene. Geometry is procedural (instanced shelves and books, no heavy GLTF) so the first load stays small. Lazy-loaded, client-only. |
| Audio | **Web Audio API, procedurally synthesised** soundscapes (rain, wind, thunder, birds, water, leaves, crickets) | No licensing risk and no download weight. Admins can upload licensed recordings per season and layer to replace any synthesised layer. |
| EPUB | **Server-side parsing** with `jszip` + `fast-xml-parser`, chapter XHTML **sanitised** with `sanitize-html`, rendered by our own reader UI | The full `.epub` never reaches the browser. The server sends one sanitised chapter at a time, after an entitlement check, and truncates it at the preview boundary. epub.js (last release 2020) needs the whole package client-side, which defeats server-side protection. |
| PDF | **pdf-lib** on the server (builds preview-only PDFs from page ranges), **pdf.js** (`pdfjs-dist`) in the browser | Visitors receive a *different file* that only contains preview pages. Entitled readers stream the full PDF through an authenticated route, never a public URL. |
| Storage | `StorageDriver` interface: **local private disk** (dev) and **S3-compatible** (Cloudflare R2, AWS S3, Backblaze B2) for production | Ebook files are never under `public/`. Covers are served through an image route. |
| Payments | `PaymentProvider` interface: **Sandbox** (dev only, clearly labelled, refuses to run in production), **Stripe** adapter planned for Stage 8 *after the owner confirms availability*. Paddle and Lemon Squeezy are alternatives. | Webhook-driven fulfilment with idempotency. Books unlock only from a verified provider event. |
| Tests | **vitest** (domain logic, content pipeline, route authorization), Playwright for smoke/E2E (Stage 9) | |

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

## 3. Content protection model

1. Upload: admins only. Magic-byte and structure checks: an EPUB must have a valid
   `META-INF/container.xml`, OPF and spine; a PDF must parse with pdf-lib. Size limit,
   SHA-256 recorded, stored under a random key in **private** storage.
2. Ingestion builds a **manifest**: spine order, TOC, per-chapter text length, page count.
   Manifests drive preview boundaries without opening the file on every request.
3. Delivery: `GET /api/read/:bookId/epub/chapters/:index` and `.../pdf`.
   Each request resolves the user (or anonymous), computes access with `domain/entitlements`,
   and either serves the full chapter, a **server-truncated** preview chapter, or 403.
   Images inside chapters go through the same check. Responses are `Cache-Control: private, no-store`.
4. Downloads: separate route with a download-permission check, logged in `downloads`.
5. Honesty: this keeps paid content off public URLs and away from unentitled users. It is
   **not DRM**. Anyone who can read a chapter can copy it. The UI and docs never claim otherwise.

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

## 6. Missing information that blocks a secure production launch

1. **Business country and legal entity.** This determines payment provider availability, tax and payouts.
2. **Payment provider account** (test keys for Stage 8, live keys at launch).
3. **Transactional email** for password reset and receipts: Resend, Postmark, AWS SES or SMTP.
   Until it's configured, reset links are written to the server log in development only.
4. **Object storage** for production: Cloudflare R2, S3 or B2 bucket and keys.
5. **Hosting and domain.** Any Node host with a persistent Postgres works (Vercel + Neon, Fly.io, Render, a VPS).
6. **Brand name, logo and colours**, and the **real book files and covers**. Seed data uses
   generated covers and original public-domain-style sample text written for this project.
7. **Policies:** refund policy, terms of sale, privacy policy (GDPR if you have EU customers).
8. Licensed audio recordings, if you want them instead of the synthesised soundscapes.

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
9. E2E tests, performance budget, security headers, deployment guide.
