import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ReaderShell } from "@/features/reader/ReaderShell";
import { authorLine, formatPrice } from "@/lib/format";
import { getCurrentUserId } from "@/server/auth/viewer";
import { getBookBySlug } from "@/server/catalog/books";
import { loadReadingContext } from "@/server/content/access";
import { readerInfo } from "@/server/content/reader-info";
import { db } from "@/server/db/client";
import { subscriptionPlans } from "@/server/db/schema";

export async function generateMetadata(props: PageProps<"/read/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const found = await getBookBySlug(slug);
  return { title: found ? `Reading: ${found.detail.title}` : "Book not found", robots: { index: false, follow: false } };
}

export default async function ReadPage(props: PageProps<"/read/[slug]">) {
  const [{ slug }, search] = await Promise.all([props.params, props.searchParams]);
  const found = await getBookBySlug(slug);
  if (!found) notFound();
  const rc = await loadReadingContext(found.row.id, await getCurrentUserId());
  if (!rc) notFound();
  const info = readerInfo(rc);

  const requested = search.format === "pdf" ? "pdf" : search.format === "epub" ? "epub" : null;
  const format = requested && info[requested] ? requested : info.epub ? "epub" : info.pdf ? "pdf" : null;
  if (!format) notFound();

  const [plan] = await db.select({ name: subscriptionPlans.name, priceCents: subscriptionPlans.priceCents, currency: subscriptionPlans.currency, interval: subscriptionPlans.interval }).from(subscriptionPlans).where(eq(subscriptionPlans.active, true)).limit(1);
  const d = found.detail;
  return (
    <ReaderShell
      key={`${d.id}-${format}`}
      format={format}
      info={info}
      book={{
        id: d.id,
        slug: d.slug,
        title: d.title,
        authors: authorLine(d.authors),
        purchasable: d.purchasable,
        price: formatPrice(d.priceCents, d.currency),
        subscriptionEligible: d.subscriptionEligible,
        plan: plan ? `${plan.name} (${formatPrice(plan.priceCents, plan.currency)} / ${plan.interval})` : null,
      }}
    />
  );
}
