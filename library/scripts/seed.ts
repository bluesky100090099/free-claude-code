/**
 * Development seed: one publisher, sample author, genres, collections, a subscription
 * plan, an admin account and sample books (metadata only; files come from `seed:files`).
 * Safe to re-run: it upserts by slug/email.
 *
 * All titles and descriptions are original placeholder content: replace them with your own.
 */
import { config } from "dotenv";
config({ path: ".env.local" });
config();

import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as s from "../src/server/db/schema";
import { hashPassword } from "../src/server/auth/password";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool, { schema: s });

const GENRES = [
  ["literary-fiction", "Literary Fiction"],
  ["fantasy", "Fantasy"],
  ["mystery", "Mystery"],
  ["essays", "Essays"],
  ["poetry", "Poetry"],
  ["young-readers", "Young Readers"],
] as const;

type SeedBook = {
  slug: string;
  title: string;
  subtitle?: string;
  description: string;
  synopsis: string;
  genres: string[];
  publishedOn: string;
  pageCount: number;
  priceCents: number;
  coverColor: string;
  coverAccent: string;
  featured?: boolean;
  popularity: number;
  purchasable?: boolean;
  subscriptionEligible?: boolean;
  allowEpubDownload?: boolean;
  allowPdfDownload?: boolean;
  previewPercent?: number;
};

const BOOKS: SeedBook[] = [
  {
    slug: "the-lamplighters-almanac",
    title: "The Lamplighter's Almanac",
    description: "A year in the life of the last lamplighter in a coastal town, told one evening at a time.",
    synopsis:
      "Every evening for forty years, Ines Varga has walked the same route, lighting the gas lamps of Port Adair. When the council votes to replace them, she begins writing down everything the lamps have seen.\n\nA quiet, luminous novel about work, memory and the small rituals that hold a town together.",
    genres: ["literary-fiction"],
    publishedOn: "2026-10-02",
    pageCount: 312,
    priceCents: 1299,
    coverColor: "#2f3b4a",
    coverAccent: "#e3b55b",
    featured: true,
    popularity: 940,
    allowEpubDownload: true,
  },
  {
    slug: "the-cartographer-of-small-hours",
    title: "The Cartographer of Small Hours",
    description: "A mapmaker discovers that the city changes shape between three and four in the morning.",
    synopsis:
      "Tobiah Marr draws maps for a living, and lately they have been wrong. Streets appear that were not there at dusk; a bridge folds itself away before dawn.\n\nA fantasy of night walks, impossible geography and the people who live in the hour nobody counts.",
    genres: ["fantasy"],
    publishedOn: "2025-11-14",
    pageCount: 428,
    priceCents: 1499,
    coverColor: "#1f2a44",
    coverAccent: "#9fc2e8",
    featured: true,
    popularity: 1210,
    allowEpubDownload: true,
    allowPdfDownload: true,
  },
  {
    slug: "murder-at-hollowmere-station",
    title: "Murder at Hollowmere Station",
    description: "Snow closes the line, the stationmaster is dead, and eleven passengers wait for the morning train.",
    synopsis:
      "When a blizzard strands the night service at a remote junction, retired archivist Mabel Quist finds herself the only person willing to ask questions.\n\nA classic locked-station mystery with a warm stove, a cold case and a timetable that doesn't quite add up.",
    genres: ["mystery"],
    publishedOn: "2026-01-20",
    pageCount: 296,
    priceCents: 999,
    coverColor: "#5a1f1f",
    coverAccent: "#f0d9a8",
    popularity: 870,
  },
  {
    slug: "a-garden-kept-in-rain",
    title: "A Garden Kept in Rain",
    subtitle: "Essays on Patience",
    description: "Twelve essays about tending things slowly: gardens, friendships, sentences.",
    synopsis:
      "Written over a decade of wet springs, these essays move from the vegetable bed to the writing desk and back again, asking what it means to wait well.",
    genres: ["essays"],
    publishedOn: "2024-04-08",
    pageCount: 204,
    priceCents: 899,
    coverColor: "#3f5b3a",
    coverAccent: "#e8e0c8",
    popularity: 410,
    allowEpubDownload: true,
  },
  {
    slug: "letters-to-the-orchard",
    title: "Letters to the Orchard",
    description: "Poems addressed to apple trees, absent friends and the turning year.",
    synopsis: "A collection of sixty poems arranged by season, from first blossom to the last windfall.",
    genres: ["poetry"],
    publishedOn: "2023-09-23",
    pageCount: 112,
    priceCents: 699,
    coverColor: "#8a4b22",
    coverAccent: "#fbe3b8",
    popularity: 260,
    previewPercent: 30,
  },
  {
    slug: "the-clockwork-fox",
    title: "The Clockwork Fox",
    description: "A brass fox wakes up in a toymaker's attic and sets out to find who wound him.",
    synopsis:
      "For readers aged eight and up: an adventure across rooftops, through a winter market and into the workshop at the edge of town.",
    genres: ["young-readers", "fantasy"],
    publishedOn: "2025-12-01",
    pageCount: 176,
    priceCents: 599,
    coverColor: "#b4602a",
    coverAccent: "#fff4dc",
    featured: true,
    popularity: 680,
  },
  {
    slug: "what-the-river-remembers",
    title: "What the River Remembers",
    description: "Three generations, one house on the riverbank, and the summer the water rose.",
    synopsis:
      "When the river floods for the first time in sixty years, Clara returns to her grandmother's house to help clear it, and finds the letters nobody was meant to read.",
    genres: ["literary-fiction"],
    publishedOn: "2026-08-15",
    pageCount: 364,
    priceCents: 1199,
    coverColor: "#264b52",
    coverAccent: "#d7efe8",
    popularity: 520,
    subscriptionEligible: false,
  },
  {
    slug: "the-winter-archive",
    title: "The Winter Archive",
    subtitle: "A Hollowmere Mystery",
    description: "Mabel Quist returns: a missing manuscript, a frozen lake, and a library that keeps secrets.",
    synopsis:
      "Invited to catalogue a country-house library over the holidays, Mabel finds a gap on the shelves where a famous manuscript should be.",
    genres: ["mystery"],
    publishedOn: "2026-11-28",
    pageCount: 318,
    priceCents: 0,
    coverColor: "#22313f",
    coverAccent: "#e9eef5",
    popularity: 150,
    purchasable: false,
  },
];

const COLLECTIONS = [
  {
    slug: "for-long-winter-evenings",
    title: "For Long Winter Evenings",
    description: "Snowbound stations, lamplit rooms and stories to read under a blanket.",
    featured: true,
    books: ["murder-at-hollowmere-station", "the-winter-archive", "the-lamplighters-almanac"],
  },
  {
    slug: "the-garden-shelf",
    title: "The Garden Shelf",
    description: "Books that smell faintly of rain and cut grass.",
    featured: true,
    books: ["a-garden-kept-in-rain", "letters-to-the-orchard", "what-the-river-remembers"],
  },
  {
    slug: "maps-and-marvels",
    title: "Maps & Marvels",
    description: "Impossible cities, clockwork animals and journeys into the unknown.",
    featured: true,
    books: ["the-cartographer-of-small-hours", "the-clockwork-fox"],
  },
];

async function main() {
  const [publisher] = await db
    .insert(s.publishers)
    .values({ slug: "lantern-and-leaf-press", name: "Lantern & Leaf Press" })
    .onConflictDoUpdate({ target: s.publishers.slug, set: { name: sql`excluded.name` } })
    .returning();

  const [author] = await db
    .insert(s.contributors)
    .values({
      slug: "rowan-ellery",
      name: "Rowan Ellery",
      bio: "Sample author profile. Replace with your own biography in the admin dashboard.",
    })
    .onConflictDoUpdate({ target: s.contributors.slug, set: { name: sql`excluded.name` } })
    .returning();

  const genreIds = new Map<string, string>();
  for (const [slug, name] of GENRES) {
    const [g] = await db
      .insert(s.genres)
      .values({ slug, name })
      .onConflictDoUpdate({ target: s.genres.slug, set: { name: sql`excluded.name` } })
      .returning();
    genreIds.set(slug, g.id);
  }

  const bookIds = new Map<string, string>();
  for (const b of BOOKS) {
    const values = {
      publisherId: publisher.id,
      slug: b.slug,
      title: b.title,
      subtitle: b.subtitle ?? null,
      description: b.description,
      synopsis: b.synopsis,
      language: "en",
      publishedOn: b.publishedOn,
      pageCount: b.pageCount,
      status: "published" as const,
      priceCents: b.priceCents,
      currency: "USD",
      coverColor: b.coverColor,
      coverAccent: b.coverAccent,
      previewPercent: b.previewPercent ?? 50,
      featured: b.featured ?? false,
      popularity: b.popularity,
      purchasable: b.purchasable ?? true,
      subscriptionEligible: b.subscriptionEligible ?? true,
      allowEpubDownload: b.allowEpubDownload ?? false,
      allowPdfDownload: b.allowPdfDownload ?? false,
    };
    const update: Partial<typeof values> = { ...values };
    delete update.slug;
    const [row] = await db
      .insert(s.books)
      .values(values)
      .onConflictDoUpdate({ target: s.books.slug, set: update })
      .returning();
    bookIds.set(b.slug, row.id);

    await db
      .insert(s.bookContributors)
      .values({ bookId: row.id, contributorId: author.id, role: "author" })
      .onConflictDoNothing();
    for (const g of b.genres) {
      await db.insert(s.bookGenres).values({ bookId: row.id, genreId: genreIds.get(g)! }).onConflictDoNothing();
    }
  }

  for (const [i, c] of COLLECTIONS.entries()) {
    const [row] = await db
      .insert(s.collections)
      .values({ slug: c.slug, title: c.title, description: c.description, featured: c.featured, position: i })
      .onConflictDoUpdate({
        target: s.collections.slug,
        set: { title: c.title, description: c.description, featured: c.featured, position: i },
      })
      .returning();
    for (const [j, slug] of c.books.entries()) {
      await db
        .insert(s.collectionBooks)
        .values({ collectionId: row.id, bookId: bookIds.get(slug)!, position: j })
        .onConflictDoNothing();
    }
  }

  await db
    .insert(s.subscriptionPlans)
    .values({
      slug: "reading-room-monthly",
      name: "Reading Room",
      description: "Read every subscription title online while your membership is active.",
      priceCents: 799,
      currency: "USD",
      interval: "month",
      scope: "all_eligible",
      includesNewReleases: true,
      allowsDownloads: false,
    })
    .onConflictDoNothing();

  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (adminEmail && adminPassword) {
    if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed an admin password in production");
    if (adminPassword.length < 10) throw new Error("SEED_ADMIN_PASSWORD must be at least 10 characters");
    // Same shape Better Auth creates: a verified user plus a "credential" account holding
    // the Argon2id hash. An existing password is never overwritten.
    const email = adminEmail.trim().toLowerCase();
    await db.insert(s.users).values({ email, name: "Site Owner", emailVerified: true, role: "admin" }).onConflictDoNothing();
    const [user] = await db.select({ id: s.users.id }).from(s.users).where(sql`lower(${s.users.email}) = ${email}`);
    const [credential] = await db
      .select({ id: s.authAccounts.id })
      .from(s.authAccounts)
      .where(sql`${s.authAccounts.userId} = ${user.id} and ${s.authAccounts.providerId} = 'credential'`);
    // Only add a password when the admin has none (e.g. after the Stage 5 migration).
    if (!credential) {
      await db.insert(s.authAccounts).values({ userId: user.id, accountId: user.id, providerId: "credential", password: await hashPassword(adminPassword) });
      await db.update(s.users).set({ emailVerified: true }).where(sql`${s.users.id} = ${user.id}`);
    }
  }

  console.log(`Seeded ${BOOKS.length} books, ${COLLECTIONS.length} collections, ${GENRES.length} genres.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
