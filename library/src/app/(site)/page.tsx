import Link from "next/link";
import { BookCover } from "@/components/BookCover";
import { BookGrid } from "@/components/BookCard";
import { site } from "@/config/site";
import { LibraryExperience } from "@/features/library3d/LibraryExperience";
import { listBooks, listFeaturedCollections } from "@/server/catalog/books";

export default async function HomePage() {
  const [featured, newest, popular, collections] = await Promise.all([
    listBooks({ featured: true, sort: "popular", limit: 5 }),
    listBooks({ sort: "newest", limit: 5 }),
    listBooks({ sort: "popular", limit: 5 }),
    listFeaturedCollections(3),
  ]);
  const onDisplay = (featured.length ? featured : popular).map((b) => ({
    id: b.id,
    slug: b.slug,
    title: b.title,
    authors: b.authors,
    coverColor: b.coverColor,
    coverAccent: b.coverAccent,
    hasCoverImage: b.hasCoverImage,
  }));

  return (
    <>
      {/* Entrance: the immersive library */}
      <section aria-labelledby="hero-title" className="relative h-[min(86vh,820px)] min-h-[520px] overflow-hidden bg-walnut text-paper">
        <LibraryExperience featured={onDisplay} />
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgb(26_19_14/0.82)_0%,rgb(26_19_14/0.55)_38%,transparent_70%)]" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[rgb(26_19_14/0.8)] to-transparent" />
        <div className="pointer-events-none relative mx-auto flex h-full max-w-7xl flex-col justify-center px-4 sm:px-6">
          <div className="pointer-events-auto max-w-xl">
            <p className="font-sans text-xs font-semibold uppercase tracking-[0.2em] text-brass-bright">{site.tagline}</p>
            <h1 id="hero-title" className="mt-4 text-5xl leading-[1.02] sm:text-6xl lg:text-7xl">
              Step inside, and stay for a chapter.
            </h1>
            <p className="mt-5 max-w-md text-lg text-paper/85">
              Wander the reading room, take a book from the table, and read the first half free. No account needed.
            </p>
            <form action="/store" role="search" className="mt-7 flex max-w-md gap-2">
              <label htmlFor="hero-search" className="sr-only">
                Search the library
              </label>
              <input id="hero-search" name="q" type="search" placeholder="Search the library…" className="field rounded-full border-paper/30 bg-paper/95" />
              <button type="submit" className="btn btn-primary shrink-0">
                Search
              </button>
            </form>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/store" className="btn btn-ghost-light">
                Browse the bookstore
              </Link>
            </div>
          </div>
        </div>
        <p className="pointer-events-none absolute bottom-4 left-4 hidden text-xs text-paper/70 sm:block">
          Drag to look around · Select a book on the table to open it
        </p>
      </section>

      {/* Books on the table, as an accessible list (the 3D scene isn't keyboard-navigable) */}
      <section aria-labelledby="featured-title" className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
        <SectionHeading id="featured-title" eyebrow="On the reading table" title="Featured books" href="/store" />
        <BookGrid books={featured} priorityCount={0} />
      </section>

      <section aria-labelledby="new-title" className="mx-auto max-w-7xl px-4 pt-20 sm:px-6">
        <SectionHeading id="new-title" eyebrow="Just shelved" title="New releases" href="/store?sort=newest" />
        <BookGrid books={newest} />
      </section>

      <section aria-labelledby="collections-title" className="mt-20 bg-parchment/60 py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHeading id="collections-title" eyebrow="Curated shelves" title="Recommended collections" />
          <ul className="grid gap-6 md:grid-cols-3">
            {collections.map((c) => (
              <li key={c.slug} className="card group relative flex flex-col p-6">
                <div className="flex h-40 items-end justify-center gap-2" aria-hidden>
                  {c.books.slice(0, 3).map((b, i) => (
                    <div key={b.id} className={`w-[26%] ${i === 1 ? "-translate-y-3" : ""} transition-transform group-hover:-translate-y-1`}>
                      <BookCover {...b} size="sm" />
                    </div>
                  ))}
                </div>
                <h3 className="mt-6 text-2xl">
                  <Link href={`/store?collection=${c.slug}`} className="after:absolute after:inset-0 hover:underline">
                    {c.title}
                  </Link>
                </h3>
                <p className="mt-2 text-sm text-ink-soft">{c.description}</p>
                <p className="mt-auto pt-4 text-sm font-medium text-brass">
                  {c.books.length} {c.books.length === 1 ? "book" : "books"} →
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="popular-title" className="mx-auto max-w-7xl px-4 pt-20 sm:px-6">
        <SectionHeading id="popular-title" eyebrow="Most borrowed" title="Popular with readers" href="/store?sort=popular" />
        <BookGrid books={popular} />
      </section>

      <section className="mx-auto mt-20 max-w-7xl px-4 sm:px-6" aria-labelledby="membership-title">
        <div className="grid items-center gap-8 overflow-hidden rounded-3xl bg-walnut px-8 py-12 text-paper md:grid-cols-[3fr_2fr] md:px-12">
          <div>
            <p className="font-sans text-xs font-semibold uppercase tracking-[0.2em] text-brass-bright">Membership</p>
            <h2 id="membership-title" className="mt-3 text-4xl">
              A reading room that’s always open
            </h2>
            <p className="mt-3 max-w-lg text-paper/85">
              Members read every title marked “Included in membership” online for as long as their membership lasts. Books you buy are yours to keep, membership or not.
            </p>
          </div>
          <div className="md:text-right">
            <Link href="/store?access=subscription" className="btn btn-primary">
              See what’s included
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

function SectionHeading({ id, eyebrow, title, href }: { id: string; eyebrow: string; title: string; href?: string }) {
  return (
    <div className="mb-8 flex items-end justify-between gap-4">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h2 id={id} className="mt-1 text-4xl text-ink">
          {title}
        </h2>
      </div>
      {href ? (
        <Link href={href} className="shrink-0 text-sm font-medium text-brass hover:underline">
          View all <span aria-hidden>→</span>
        </Link>
      ) : null}
    </div>
  );
}
