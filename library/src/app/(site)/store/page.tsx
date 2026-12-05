import type { Metadata } from "next";
import Link from "next/link";
import { BookGrid } from "@/components/BookCard";
import { getCollection, listBooks, listGenres, SORTS, type SortKey } from "@/server/catalog/books";

export const metadata: Metadata = { title: "Bookstore" };

type Search = { q?: string; genre?: string; sort?: string; access?: string; collection?: string };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function StorePage({ searchParams }: PageProps<"/store">) {
  const raw = await searchParams;
  const params: Search = {
    q: one(raw.q)?.slice(0, 100),
    genre: one(raw.genre),
    sort: one(raw.sort),
    access: one(raw.access),
    collection: one(raw.collection),
  };
  const sort: SortKey = params.sort && params.sort in SORTS ? (params.sort as SortKey) : "popular";
  const access = params.access === "subscription" || params.access === "purchase" ? params.access : undefined;

  const [books, genres, collection] = await Promise.all([
    listBooks({ q: params.q, genre: params.genre, sort, access, collection: params.collection }),
    listGenres(),
    params.collection ? getCollection(params.collection) : null,
  ]);

  const heading = collection?.title ?? (access === "subscription" ? "Included with membership" : "The Bookstore");
  const active = Boolean(params.q || params.genre || access || params.collection);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <p className="eyebrow">Browse &amp; buy</p>
      <h1 className="mt-2 text-5xl text-ink">{heading}</h1>
      {collection?.description ? <p className="mt-3 max-w-2xl text-ink-soft">{collection.description}</p> : null}

      <form method="get" className="card mt-8 grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-end" aria-label="Filter books">
        {params.collection ? <input type="hidden" name="collection" value={params.collection} /> : null}
        <div>
          <label htmlFor="q" className="mb-1 block text-sm font-medium">Search</label>
          <input id="q" name="q" type="search" defaultValue={params.q} placeholder="Title, author or theme" className="field" />
        </div>
        <div>
          <label htmlFor="genre" className="mb-1 block text-sm font-medium">Genre</label>
          <select id="genre" name="genre" defaultValue={params.genre ?? ""} className="field">
            <option value="">All genres</option>
            {genres.map((g) => (
              <option key={g.slug} value={g.slug}>
                {g.name} ({g.count})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="access" className="mb-1 block text-sm font-medium">Availability</label>
          <select id="access" name="access" defaultValue={access ?? ""} className="field">
            <option value="">Everything</option>
            <option value="purchase">Available to buy</option>
            <option value="subscription">Included in membership</option>
          </select>
        </div>
        <div>
          <label htmlFor="sort" className="mb-1 block text-sm font-medium">Sort by</label>
          <select id="sort" name="sort" defaultValue={sort} className="field">
            {Object.entries(SORTS).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
        </div>
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary">Apply</button>
          {active ? <Link href="/store" className="btn btn-secondary">Clear</Link> : null}
        </div>
      </form>

      <p className="mt-8 text-sm text-muted" aria-live="polite">
        {books.length} {books.length === 1 ? "book" : "books"}
        {params.q ? <> matching “{params.q}”</> : null}
      </p>
      <div className="mt-6">
        {books.length ? (
          <BookGrid books={books} priorityCount={5} />
        ) : (
          <div className="card px-6 py-16 text-center">
            <p className="font-display text-2xl">Nothing on these shelves yet.</p>
            <p className="mt-2 text-ink-soft">Try a different search, or <Link className="underline" href="/store">browse everything</Link>.</p>
          </div>
        )}
      </div>
    </div>
  );
}
