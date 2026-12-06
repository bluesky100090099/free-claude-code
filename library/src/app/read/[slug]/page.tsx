import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ReaderShell } from "@/features/reader/ReaderShell";
import { authorLine, formatPrice } from "@/lib/format";
import type { AccountReading } from "@/features/reader/account-sync";
import { getCurrentUser } from "@/server/auth/viewer";
import { getBookBySlug } from "@/server/catalog/books";
import { loadReadingContext } from "@/server/content/access";
import { readerInfo } from "@/server/content/reader-info";
import { db } from "@/server/db/client";
import { subscriptionPlans } from "@/server/db/schema";
import { getProgress, listBookmarks } from "@/server/reading/personal";

export async function generateMetadata(props: PageProps<"/read/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const viewer = await getCurrentUser();
  const found = await getBookBySlug(slug, { anyStatus: viewer?.role === "admin" });
  return { title: found ? `Reading: ${found.detail.title}` : "Book not found", robots: { index: false, follow: false } };
}

export default async function ReadPage(props: PageProps<"/read/[slug]">) {
  const [{ slug }, search] = await Promise.all([props.params, props.searchParams]);
  const viewer = await getCurrentUser();
  // Administrators can open drafts and archived books here to check them before publishing;
  // everyone else only finds published books. The reading API applies the same rule.
  const found = await getBookBySlug(slug, { anyStatus: viewer?.role === "admin" });
  if (!found) notFound();
  const rc = await loadReadingContext(found.row.id, viewer?.id ?? null);
  if (!rc) notFound();
  const info = readerInfo(rc);

  const requested = search.format === "pdf" ? "pdf" : search.format === "epub" ? "epub" : null;
  const format = requested && info[requested] ? requested : info.epub ? "epub" : info.pdf ? "pdf" : null;
  if (!format) notFound();

  const [plan] = await db.select({ name: subscriptionPlans.name, priceCents: subscriptionPlans.priceCents, currency: subscriptionPlans.currency, interval: subscriptionPlans.interval }).from(subscriptionPlans).where(eq(subscriptionPlans.active, true)).limit(1);
  const d = found.detail;
  // Signed-in readers get their saved position and bookmarks (for this format) from the account.
  let account: AccountReading | null = null;
  if (viewer) {
    const [progress, marks] = await Promise.all([getProgress(viewer.id, d.id), listBookmarks(viewer.id, d.id)]);
    account = { progress, bookmarks: marks.filter((b) => b.locator.format === format) };
  }
  return (
    <ReaderShell
      key={`${d.id}-${format}`}
      format={format}
      info={info}
      account={account}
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
