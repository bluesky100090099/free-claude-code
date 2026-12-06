import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { formatDate, formatPrice } from "@/lib/format";
import { downloadHistory, purchaseHistory } from "@/server/account/history";
import { getCurrentUser } from "@/server/auth/viewer";

export const metadata: Metadata = { title: "Purchases and downloads", robots: { index: false } };

const ORDER_STATUS: Record<string, string> = { paid: "Paid", refunded: "Refunded", failed: "Payment failed", pending: "Awaiting payment" };

export default async function PurchasesPage() {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/sign-in?next=/account/purchases");
  const [orders, dls] = await Promise.all([purchaseHistory(viewer.id), downloadHistory(viewer.id)]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <p className="eyebrow">Account</p>
      <h1 className="mt-2 text-5xl text-ink">Purchases and downloads</h1>

      <section aria-labelledby="orders-h" className="mt-10">
        <h2 id="orders-h" className="text-3xl text-ink">Purchase history</h2>
        {orders.length ? (
          <ul className="mt-4 grid gap-2" data-testid="purchase-history">
            {orders.map((o) => (
              <li key={o.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <Link href={`/books/${o.slug}`} className="font-medium text-ink hover:underline">
                    {o.title}
                  </Link>
                  <p className="text-sm text-muted">
                    {formatDate(o.paidAt ?? o.createdAt)} · {ORDER_STATUS[o.status] ?? o.status}
                    {o.refundedAt ? ` on ${formatDate(o.refundedAt)}` : ""}
                    {o.discountCents > 0 ? ` · discount ${formatPrice(o.discountCents, o.currency)}` : ""}
                    {o.provider === "sandbox" ? " · test order, no real payment" : ""}
                  </p>
                </div>
                <span className="font-display text-xl">{formatPrice(o.totalCents, o.currency)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-ink-soft">No purchases yet.</p>
        )}
      </section>

      <section aria-labelledby="dl-h" className="mt-12">
        <h2 id="dl-h" className="text-3xl text-ink">Download history</h2>
        {dls.length ? (
          <ul className="mt-4 grid gap-1 text-sm" data-testid="download-history">
            {dls.map((d) => (
              <li key={d.id} className="flex justify-between gap-3 border-b border-line py-2">
                <span>
                  {d.title} ({d.format.toUpperCase()})
                </span>
                <span className="text-muted">{formatDate(d.createdAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-ink-soft">You haven’t downloaded any books.</p>
        )}
      </section>
      <p className="mt-10 text-sm">
        <Link href="/library" className="underline">
          Back to my library
        </Link>
      </p>
    </div>
  );
}
