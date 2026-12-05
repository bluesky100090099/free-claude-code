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
| Auth | **Recommended for Stage 5: Better Auth** (maintained, Drizzle adapter, database sessions) with our Argon2id hashing. Until then every request is anonymous through one seam, `server/auth/viewer.ts` | See §9. Nothing outside `getCurrentUserId()` reads cookies or sessions, so the auth library can change without touching content delivery. |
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
| `/api/me/progress`, `/api/me/bookmarks` | Account sync (401 until Stage 5). Same-origin check on writes. |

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
9. E2E tests, performance budget, security headers, deployment guide.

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
