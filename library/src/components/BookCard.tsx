import Link from "next/link";
import type { BookCard as BookCardData } from "@/server/catalog/books";
import { authorLine, formatPrice } from "@/lib/format";
import { BookCover } from "./BookCover";

export function BookCard({ book, priority }: { book: BookCardData; priority?: boolean }) {
  return (
    <article className="group relative flex flex-col">
      <div className="transition-transform duration-300 ease-[var(--ease-gentle)] group-hover:-translate-y-1 motion-reduce:transform-none">
        <BookCover {...book} size="md" priority={priority} />
      </div>
      <h3 className="mt-4 font-display text-xl leading-tight text-ink">
        <Link href={`/books/${book.slug}`} className="after:absolute after:inset-0 hover:underline focus-visible:underline">
          {book.title}
        </Link>
      </h3>
      <p className="mt-1 text-sm text-muted">{authorLine(book.authors)}</p>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <PriceTag book={book} />
      </p>
    </article>
  );
}

export function PriceTag({ book }: { book: Pick<BookCardData, "purchasable" | "priceCents" | "currency" | "subscriptionEligible"> }) {
  return (
    <>
      {book.purchasable ? (
        <span className="font-semibold text-ink">{formatPrice(book.priceCents, book.currency)}</span>
      ) : null}
      {book.subscriptionEligible ? (
        <span className="rounded-full bg-moss/10 px-2 py-0.5 text-xs font-medium text-moss">
          {book.purchasable ? "Included in membership" : "Membership only"}
        </span>
      ) : null}
    </>
  );
}

export function BookGrid({ books, priorityCount = 0 }: { books: BookCardData[]; priorityCount?: number }) {
  return (
    <ul className="grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {books.map((b, i) => (
        <li key={b.id}>
          <BookCard book={b} priority={i < priorityCount} />
        </li>
      ))}
    </ul>
  );
}
