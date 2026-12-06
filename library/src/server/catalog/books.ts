import "server-only";
import { and, asc, desc, eq, exists, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  bookContributors,
  bookGenres,
  books,
  collectionBooks,
  collections,
  contributors,
  genres,
  publishers,
} from "@/server/db/schema";

export type BookCard = {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  description: string;
  authors: string[];
  genres: { slug: string; name: string }[];
  priceCents: number;
  currency: string;
  purchasable: boolean;
  subscriptionEligible: boolean;
  publishedOn: string | null;
  coverColor: string;
  coverAccent: string;
  hasCoverImage: boolean;
  popularity: number;
};

export const SORTS = {
  popular: "Most popular",
  newest: "Newest",
  "price-asc": "Price: low to high",
  "price-desc": "Price: high to low",
  title: "Title A–Z",
} as const;
export type SortKey = keyof typeof SORTS;

export type BookQuery = {
  q?: string;
  genre?: string;
  collection?: string;
  access?: "subscription" | "purchase";
  sort?: SortKey;
  limit?: number;
  featured?: boolean;
};

const published = eq(books.status, "published");

/** Escape LIKE wildcards in user input. */
function likeTerm(q: string) {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export async function listBooks(query: BookQuery = {}): Promise<BookCard[]> {
  const where: SQL[] = [published];

  const q = query.q?.trim().slice(0, 100);
  if (q) {
    const term = likeTerm(q);
    where.push(
      or(
        ilike(books.title, term),
        ilike(books.subtitle, term),
        ilike(books.description, term),
        exists(
          db
            .select({ one: sql`1` })
            .from(bookContributors)
            .innerJoin(contributors, eq(contributors.id, bookContributors.contributorId))
            .where(and(eq(bookContributors.bookId, books.id), ilike(contributors.name, term))),
        ),
      )!,
    );
  }
  if (query.genre) {
    where.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(bookGenres)
          .innerJoin(genres, eq(genres.id, bookGenres.genreId))
          .where(and(eq(bookGenres.bookId, books.id), eq(genres.slug, query.genre))),
      ),
    );
  }
  if (query.collection) {
    where.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(collectionBooks)
          .innerJoin(collections, eq(collections.id, collectionBooks.collectionId))
          .where(and(eq(collectionBooks.bookId, books.id), eq(collections.slug, query.collection))),
      ),
    );
  }
  if (query.access === "subscription") where.push(eq(books.subscriptionEligible, true));
  if (query.access === "purchase") where.push(eq(books.purchasable, true));
  if (query.featured) where.push(eq(books.featured, true));

  const order = {
    popular: [desc(books.popularity), asc(books.title)],
    newest: [sql`${books.publishedOn} desc nulls last`, asc(books.title)],
    "price-asc": [asc(books.priceCents), asc(books.title)],
    "price-desc": [desc(books.priceCents), asc(books.title)],
    title: [asc(books.title)],
  }[query.sort ?? "popular"];

  const rows = await db
    .select()
    .from(books)
    .where(and(...where))
    .orderBy(...order)
    .limit(Math.min(query.limit ?? 60, 200));

  return hydrate(rows);
}

/** Published books by id, as cards, in the order given. */
/** Cards for these ids, in order. `includeArchived` is for books a reader owns: they keep them. */
export async function booksByIds(ids: string[], opts: { includeArchived?: boolean } = {}): Promise<BookCard[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const visible = opts.includeArchived ? inArray(books.status, ["published", "archived"]) : published;
  const rows = await db.select().from(books).where(and(visible, inArray(books.id, unique)));
  const cards = await hydrate(rows);
  const byId = new Map(cards.map((c) => [c.id, c]));
  return unique.map((id) => byId.get(id)).filter((c): c is BookCard => Boolean(c));
}

async function hydrate(rows: (typeof books.$inferSelect)[]): Promise<BookCard[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [authorRows, genreRows] = await Promise.all([
    db
      .select({ bookId: bookContributors.bookId, name: contributors.name })
      .from(bookContributors)
      .innerJoin(contributors, eq(contributors.id, bookContributors.contributorId))
      .where(and(inArray(bookContributors.bookId, ids), eq(bookContributors.role, "author")))
      .orderBy(asc(bookContributors.position)),
    db
      .select({ bookId: bookGenres.bookId, slug: genres.slug, name: genres.name })
      .from(bookGenres)
      .innerJoin(genres, eq(genres.id, bookGenres.genreId))
      .where(inArray(bookGenres.bookId, ids))
      .orderBy(asc(genres.name)),
  ]);

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    subtitle: r.subtitle,
    description: r.description,
    authors: authorRows.filter((a) => a.bookId === r.id).map((a) => a.name),
    genres: genreRows.filter((g) => g.bookId === r.id).map(({ slug, name }) => ({ slug, name })),
    priceCents: r.priceCents,
    currency: r.currency,
    purchasable: r.purchasable,
    subscriptionEligible: r.subscriptionEligible,
    publishedOn: r.publishedOn,
    coverColor: r.coverColor,
    coverAccent: r.coverAccent,
    hasCoverImage: r.coverKey !== null,
    popularity: r.popularity,
  }));
}

export async function listGenres() {
  return db
    .select({ slug: genres.slug, name: genres.name, count: sql<number>`count(${books.id})::int` })
    .from(genres)
    .leftJoin(bookGenres, eq(bookGenres.genreId, genres.id))
    .leftJoin(books, and(eq(books.id, bookGenres.bookId), published))
    .groupBy(genres.id)
    .orderBy(asc(genres.name));
}

export async function listFeaturedCollections(limitBooks = 6) {
  const cols = await db
    .select()
    .from(collections)
    .where(eq(collections.featured, true))
    .orderBy(asc(collections.position));
  return Promise.all(
    cols.map(async (c) => ({
      slug: c.slug,
      title: c.title,
      description: c.description,
      books: await listBooks({ collection: c.slug, limit: limitBooks, sort: "popular" }),
    })),
  );
}

export async function getCollection(slug: string) {
  const [c] = await db.select().from(collections).where(eq(collections.slug, slug));
  return c ?? null;
}

export async function bookAuthors(bookId: string): Promise<string[]> {
  const rows = await db
    .select({ name: contributors.name })
    .from(bookContributors)
    .innerJoin(contributors, eq(contributors.id, bookContributors.contributorId))
    .where(and(eq(bookContributors.bookId, bookId), eq(bookContributors.role, "author")))
    .orderBy(asc(bookContributors.position));
  return rows.map((r) => r.name);
}

export type BookDetail = BookCard & {
  synopsis: string | null;
  language: string;
  pageCount: number | null;
  allowOnlineReading: boolean;
  contributors: { name: string; role: string; bio: string | null }[];
  publisher: string | null;
};

/**
 * A published book by slug, with contributors. Drafts and archived books are not public;
 * `anyStatus` is only for callers that have already confirmed the viewer is an administrator
 * (the reader's admin preview of drafts).
 */
export async function getBookBySlug(slug: string, opts: { anyStatus?: boolean } = {}): Promise<{ row: typeof books.$inferSelect; detail: BookDetail } | null> {
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) return null;
  const [row] = await db.select().from(books).where(opts.anyStatus ? eq(books.slug, slug) : and(eq(books.slug, slug), published));
  if (!row) return null;
  const [[card], people, [pub]] = await Promise.all([
    hydrate([row]),
    db
      .select({ name: contributors.name, role: bookContributors.role, bio: contributors.bio })
      .from(bookContributors)
      .innerJoin(contributors, eq(contributors.id, bookContributors.contributorId))
      .where(eq(bookContributors.bookId, row.id))
      .orderBy(asc(bookContributors.position)),
    row.publisherId ? db.select({ name: publishers.name }).from(publishers).where(eq(publishers.id, row.publisherId)) : Promise.resolve([]),
  ]);
  return {
    row,
    detail: {
      ...card,
      synopsis: row.synopsis,
      language: row.language,
      pageCount: row.pageCount,
      allowOnlineReading: row.allowOnlineReading,
      contributors: people,
      publisher: pub?.name ?? null,
    },
  };
}

/** Other published books sharing a genre, most popular first; falls back to popular titles. */
export async function relatedBooks(bookId: string, limit = 4): Promise<BookCard[]> {
  const genreIds = db.select({ id: bookGenres.genreId }).from(bookGenres).where(eq(bookGenres.bookId, bookId));
  const rows = await db
    .select()
    .from(books)
    .where(
      and(
        published,
        sql`${books.id} <> ${bookId}`,
        exists(db.select().from(bookGenres).where(and(eq(bookGenres.bookId, books.id), inArray(bookGenres.genreId, genreIds)))),
      ),
    )
    .orderBy(desc(books.popularity))
    .limit(limit);
  if (rows.length < limit) {
    const more = await db
      .select()
      .from(books)
      .where(and(published, sql`${books.id} <> ${bookId}`, rows.length ? sql`${books.id} not in ${rows.map((r) => r.id)}` : sql`true`))
      .orderBy(desc(books.popularity))
      .limit(limit - rows.length);
    rows.push(...more);
  }
  return hydrate(rows);
}
