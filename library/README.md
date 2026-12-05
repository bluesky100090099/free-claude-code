# Lantern & Leaf: seasonal 3D library and ebook store

An immersive, seasonal 3D reading room plus a fast 2D bookstore, a protected ebook
reader, purchases and memberships. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the
architecture, the security model, payment-provider options and the stage plan.

## Run locally

Requirements: Node 22+, PostgreSQL 14+.

```bash
cp .env.example .env.local          # then edit values
createdb library_dev                # or point DATABASE_URL at any Postgres
npm install
npm run db:migrate                  # apply SQL migrations in drizzle/
npm run db:seed                     # sample catalogue + admin (ADMIN_EMAIL / SEED_ADMIN_PASSWORD)
npm run dev                         # http://localhost:3000
```

Checks: `npm run check` (route types + TypeScript, ESLint, unit tests).

## What works today (Stages 1–3)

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

## Not built yet

Book details and reader (Stage 4), accounts (5), admin (6), purchases and memberships (7),
real payment provider (8), deployment hardening and S3 storage (9). The access-control and
preview rules these depend on are already implemented and tested in `src/domain/`.

## Sample content

All seeded titles, descriptions and the author "Rowan Ellery" are original placeholders.
Replace them with your own books.
