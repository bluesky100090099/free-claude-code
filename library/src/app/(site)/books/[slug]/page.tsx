import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { BookCover } from "@/components/BookCover";
import { BookGrid } from "@/components/BookCard";
import { appUrl, site } from "@/config/site";
import { ContinueReading } from "@/features/reader/ContinueReading";
import { authorLine, formatDate, formatPrice } from "@/lib/format";
import { SaveBookButton } from "@/app/(site)/account/AccountForms";
import { isSaved } from "@/server/account/library";
import { getCurrentUser } from "@/server/auth/viewer";
import { getBookBySlug, relatedBooks } from "@/server/catalog/books";
import { loadReadingContext } from "@/server/content/access";
import { readerInfo, type ReaderInfo } from "@/server/content/reader-info";
import { db } from "@/server/db/client";
import { subscriptionPlans } from "@/server/db/schema";

const LANGUAGES: Record<string, string> = { en: "English", fr: "French", ar: "Arabic", es: "Spanish", de: "German" };

export async function generateMetadata(props: PageProps<"/books/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const found = await getBookBySlug(slug);
  if (!found) return { title: "Book not found" };
  const { detail } = found;
  return {
    title: `${detail.title} by ${authorLine(detail.authors)}`,
    description: detail.description,
    alternates: { canonical: `/books/${detail.slug}` },
    openGraph: { title: detail.title, description: detail.description, type: "book" },
  };
}

export default async function BookPage(props: PageProps<"/books/[slug]">) {
  const { slug } = await props.params;
  const found = await getBookBySlug(slug);
  if (!found) notFound();
  const { row, detail } = found;

  const viewer = await getCurrentUser();
  const [rc, related, plans, saved] = await Promise.all([
    loadReadingContext(row.id, viewer?.id ?? null),
    relatedBooks(row.id, 4),
    db.select().from(subscriptionPlans).where(eq(subscriptionPlans.active, true)),
    viewer ? isSaved(viewer.id, row.id) : false,
  ]);
  const info = rc ? readerInfo(rc) : null;
  const plan = plans[0] ?? null;
  const authors = authorLine(detail.authors);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Book",
    name: detail.title,
    author: detail.authors.map((name) => ({ "@type": "Person", name })),
    publisher: detail.publisher ? { "@type": "Organization", name: detail.publisher } : undefined,
    datePublished: detail.publishedOn ?? undefined,
    inLanguage: detail.language,
    numberOfPages: detail.pageCount ?? undefined,
    description: detail.description,
    url: `${appUrl()}/books/${detail.slug}`,
    genre: detail.genres.map((g) => g.name),
    offers: detail.purchasable
      ? { "@type": "Offer", price: (detail.priceCents / 100).toFixed(2), priceCurrency: detail.currency, availability: "https://schema.org/PreOrder" }
      : undefined,
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6">
        <nav aria-label="Breadcrumb" className="text-sm text-muted">
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link href="/store" className="hover:underline">
                Bookstore
              </Link>
            </li>
            {detail.genres[0] ? (
              <>
                <li aria-hidden>/</li>
                <li>
                  <Link href={`/store?genre=${detail.genres[0].slug}`} className="hover:underline">
                    {detail.genres[0].name}
                  </Link>
                </li>
              </>
            ) : null}
            <li aria-hidden>/</li>
            <li aria-current="page" className="text-ink">
              {detail.title}
            </li>
          </ol>
        </nav>

        <div className="mt-8 grid gap-10 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-12">
          <div className="mx-auto w-full max-w-xs md:max-w-none">
            <BookCover {...detail} size="lg" priority />
          </div>

          <div>
            <p className="eyebrow">{detail.genres.map((g) => g.name).join(" · ")}</p>
            <h1 className="mt-2 text-4xl leading-tight sm:text-5xl">{detail.title}</h1>
            {detail.subtitle ? <p className="mt-2 font-display text-2xl text-ink-soft">{detail.subtitle}</p> : null}
            <p className="mt-3 text-lg">
              by <span className="font-semibold">{authors}</span>
            </p>
            <p className="mt-6 text-lg leading-relaxed text-ink-soft">{detail.description}</p>

            {detail.synopsis ? (
              <section aria-labelledby="synopsis-title" className="mt-10">
                <h2 id="synopsis-title" className="text-2xl">
                  Synopsis
                </h2>
                <div className="mt-3 space-y-4 leading-relaxed">
                  {detail.synopsis.split(/\n{2,}/).map((para, i) => (
                    <p key={i}>{para}</p>
                  ))}
                </div>
              </section>
            ) : null}

            <section aria-labelledby="details-title" className="mt-10">
              <h2 id="details-title" className="text-2xl">
                Details
              </h2>
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                {detail.publisher ? <Detail term="Publisher" value={detail.publisher} /> : null}
                {detail.publishedOn ? <Detail term="Published" value={formatDate(detail.publishedOn)} /> : null}
                <Detail term="Language" value={LANGUAGES[detail.language] ?? detail.language} />
                {detail.pageCount ? <Detail term="Length" value={`${detail.pageCount} pages (print equivalent)`} /> : null}
                <Detail term="Formats" value={formatsLabel(info)} />
              </dl>
            </section>

            {detail.contributors.some((c) => c.bio) ? (
              <section aria-labelledby="author-title" className="mt-10">
                <h2 id="author-title" className="text-2xl">
                  About the author
                </h2>
                {detail.contributors
                  .filter((c) => c.bio)
                  .map((c) => (
                    <p key={c.name} className="mt-3 leading-relaxed">
                      <span className="font-semibold">{c.name}</span> {c.bio}
                    </p>
                  ))}
              </section>
            ) : null}
          </div>

          <aside aria-label="Reading and buying options" className="md:col-span-2 lg:col-span-1">
            <div className="lg:sticky lg:top-24">
              <ReadingOptions slug={detail.slug} info={info} allowOnline={detail.allowOnlineReading} />
              <ContinueReading bookId={detail.id} slug={detail.slug} />
              {viewer ? (
                <div className="mt-4">
                  <SaveBookButton bookId={detail.id} saved={saved} />
                </div>
              ) : (
                <p className="text-sm text-muted">
                  <Link href={`/sign-in?next=${encodeURIComponent(`/books/${detail.slug}`)}`} className="font-medium text-ink underline-offset-2 hover:underline">
                    Sign in
                  </Link>{" "}
                  to save this book and sync your reading across devices.
                </p>
              )}
              <BuyingOptions detail={detail} plan={plan} info={info} />
            </div>
          </aside>
        </div>

        {related.length ? (
          <section aria-labelledby="related-title" className="pt-20">
            <p className="eyebrow">From the same shelves</p>
            <h2 id="related-title" className="mb-8 mt-1 text-4xl">
              You may also like
            </h2>
            <BookGrid books={related} />
          </section>
        ) : null}
      </div>
    </>
  );
}

function Detail({ term, value }: { term: string; value: string }) {
  return (
    <>
      <dt className="text-muted">{term}</dt>
      <dd>{value}</dd>
    </>
  );
}

function formatsLabel(info: ReaderInfo | null) {
  const f = [info?.epub ? "EPUB" : null, info?.pdf ? "PDF" : null].filter(Boolean);
  return f.length ? `${f.join(" and ")}, read online` : "Reading copy not yet available";
}

function ReadingOptions({ slug, info, allowOnline }: { slug: string; info: ReaderInfo | null; allowOnline: boolean }) {
  const full = info?.access.level === "full";
  const epub = info?.epub;
  const pdf = info?.pdf;
  if (!epub && !pdf) {
    return (
      <section className="card p-5" aria-labelledby="read-title">
        <h2 id="read-title" className="text-xl">
          Read online
        </h2>
        <p className="mt-2 text-sm text-muted">The reading copy of this book hasn’t been published yet.</p>
      </section>
    );
  }
  const readableChapters = epub ? epub.chapters.filter((c) => c.status !== "locked").length : 0;
  return (
    <section className="card p-5" aria-labelledby="read-title">
      <h2 id="read-title" className="text-xl">
        {full ? "Read the book" : "Free preview"}
      </h2>
      {full ? (
        <p className="mt-2 text-sm text-muted">You have the full book.</p>
      ) : (
        <>
          {!allowOnline ? <p className="mt-2 text-sm text-muted">This title is available to read online as a preview only.</p> : null}
          <ul className="mt-2 space-y-1 text-sm">
            {epub ? (
              <li data-testid="epub-preview-summary">
                <span className="font-semibold">Ebook:</span> about the first {epub.sharePercent}% ({readableChapters} of {epub.chapters.length} sections{epub.chapters.some((c) => c.status === "partial") ? ", the last one in part" : ""})
              </li>
            ) : null}
            {pdf ? (
              <li data-testid="pdf-preview-summary">
                <span className="font-semibold">PDF:</span> pages 1–{pdf.readablePages} of {pdf.pageCount}
              </li>
            ) : null}
          </ul>
          <p className="mt-2 text-sm text-muted">No account needed.</p>
        </>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {epub ? (
          <Link href={`/read/${slug}?format=epub`} className="btn btn-primary">
            {full ? "Read ebook" : "Read the preview"}
          </Link>
        ) : null}
        {pdf ? (
          <Link href={`/read/${slug}?format=pdf`} className={epub ? "btn btn-secondary" : "btn btn-primary"}>
            {full ? "Open PDF" : epub ? "PDF preview" : "Read the preview"}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function BuyingOptions({
  detail,
  plan,
  info,
}: {
  detail: { purchasable: boolean; priceCents: number; currency: string; subscriptionEligible: boolean };
  plan: { name: string; priceCents: number; currency: string; interval: string } | null;
  info: ReaderInfo | null;
}) {
  if (info?.access.level === "full") return null;
  return (
    <section className="card mt-6 p-5" aria-labelledby="buy-title">
      <h2 id="buy-title" className="text-xl">
        Keep reading
      </h2>
      <ul className="mt-3 space-y-4 text-sm">
        {detail.purchasable ? (
          <li>
            <p className="flex items-baseline justify-between gap-3">
              <span className="font-semibold">Buy the ebook</span>
              <span className="font-display text-2xl">{formatPrice(detail.priceCents, detail.currency)}</span>
            </p>
            <p className="mt-1 text-muted">Yours to keep, with or without a membership.</p>
          </li>
        ) : null}
        {detail.subscriptionEligible && plan ? (
          <li>
            <p className="flex items-baseline justify-between gap-3">
              <span className="font-semibold">{plan.name}</span>
              <span>
                {formatPrice(plan.priceCents, plan.currency)} / {plan.interval}
              </span>
            </p>
            <p className="mt-1 text-muted">Read this and every included book online while your membership is active.</p>
          </li>
        ) : (
          <li className="text-muted">Not included in the membership.</li>
        )}
      </ul>
      <p role="status" className="mt-4 rounded-xl bg-parchment px-3 py-2 text-sm">
        Checkout isn’t open yet: payments for {site.name} are still being set up. The free preview is available now.
      </p>
    </section>
  );
}
