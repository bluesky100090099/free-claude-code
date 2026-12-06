import Link from "next/link";
import { notFound } from "next/navigation";
import { formatPrice } from "@/lib/format";
import { orderDetail } from "@/server/admin/commerce";
import { requireAdminPage } from "@/server/admin/guard";
import { dateTime } from "../../format";
import { PaymentEvents } from "../../PaymentEvents";
import { RefundForm } from "./RefundForm";

export const metadata = { title: "Order" };

export default async function OrderPage(props: PageProps<"/admin/orders/[orderId]">) {
  const { orderId } = await props.params;
  await requireAdminPage(`/admin/orders/${orderId}`);
  const d = await orderDetail(orderId);
  if (!d) notFound();
  const o = d.order;
  return (
    <div className="grid gap-6">
      <div>
        <Link href="/admin/orders" className="text-sm text-ink-soft hover:underline">
          ← All orders
        </Link>
        <h1 className="mt-1 font-display text-4xl">Order {formatPrice(o.totalCents, o.currency)}</h1>
        <p className="mt-1 text-ink-soft" data-testid="order-status">
          Status: <strong>{o.status}</strong>
          {o.provider === "sandbox" ? " · test order (sandbox), no real money" : ` · ${o.provider}`}
        </p>
      </div>
      <section className="card grid gap-2 p-5 text-sm" aria-label="Order details">
        <p>
          Reader:{" "}
          <Link href={`/admin/users/${o.userId}`} className="font-medium hover:underline">
            {d.name || d.email}
          </Link>{" "}
          ({d.email})
        </p>
        <p>Created: {dateTime(o.createdAt)}</p>
        {o.paidAt ? <p>Paid: {dateTime(o.paidAt)}</p> : null}
        {o.refundedAt ? <p>Refunded: {dateTime(o.refundedAt)}</p> : null}
        <p>Provider reference: <code>{o.providerRef ?? "—"}</code></p>
        <ul className="mt-2 list-disc pl-5">
          {d.items.map((i) => (
            <li key={i.bookId}>
              <Link href={`/admin/books/${i.bookId}`} className="hover:underline">
                {i.title}
              </Link>{" "}
              · {formatPrice(i.priceCents, i.currency)}
            </li>
          ))}
        </ul>
        {o.discountCents > 0 ? (
          <p data-testid="order-discount">
            Discount: −{formatPrice(o.discountCents, o.currency)}
            {d.couponCode ? (
              <>
                {" "}with code <code>{d.couponCode}</code>
              </>
            ) : null}
          </p>
        ) : null}
        <p data-testid="order-downloads">Downloads of this book by the reader: {d.downloads}</p>
      </section>
      {o.status === "paid" ? (
        <section className="card p-5" aria-labelledby="refund-h">
          <h2 id="refund-h" className="mb-2 text-lg font-semibold">Refund</h2>
          <p className="mb-3 text-sm text-ink-soft">
            The refund is requested from the payment provider; the reader loses the book when the provider confirms it.
            {d.downloads > 0
              ? ` The reader has downloaded this book ${d.downloads} time${d.downloads === 1 ? "" : "s"}: a downloaded copy can’t be taken back remotely.`
              : " The reader hasn’t downloaded it."}
          </p>
          <RefundForm orderId={o.id} />
        </section>
      ) : null}
      <PaymentEvents events={d.events} />
    </div>
  );
}
