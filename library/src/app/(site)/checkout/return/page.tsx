import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { formatDate, formatPrice } from "@/lib/format";
import { getCurrentUser } from "@/server/auth/viewer";
import { checkoutStatus } from "@/server/payments/checkout";
import { liveApproved } from "@/server/payments/config";

export const metadata: Metadata = { title: "Checkout status", robots: { index: false, follow: false } };

/**
 * Where a provider sends the reader back. It only READS the order or membership: access comes
 * from the verified payment event, which may arrive a moment later (the page refreshes itself
 * while it waits).
 */
export default async function CheckoutReturnPage(props: PageProps<"/checkout/return">) {
  const q = await props.searchParams;
  const order = typeof q.order === "string" ? q.order : undefined;
  const membership = typeof q.membership === "string" ? q.membership : undefined;
  const viewer = await getCurrentUser();
  if (!viewer) redirect(`/sign-in?next=${encodeURIComponent(`/checkout/return?${order ? `order=${order}` : `membership=${membership ?? ""}`}`)}`);
  const s = await checkoutStatus(viewer.id, { order, membership });
  if (!s) notFound();
  const test = s.provider === "sandbox" || (s.provider !== "manual" && !liveApproved());

  let heading: string;
  let body: React.ReactNode;
  let waiting = false;
  if (s.kind === "order") {
    switch (s.status) {
      case "paid":
        heading = "Payment confirmed";
        body = <>“{s.title}” is in your library now and is yours to keep.</>;
        break;
      case "pending":
        if (q.canceled === "1") {
          heading = "Checkout not finished";
          body = <>You left the payment page, so nothing was charged. You can start again from the book page.</>;
          break;
        }
        if (q.problem === "capture") {
          heading = "We couldn’t confirm the payment yet";
          body = <>The payment provider didn’t complete the payment. If you were charged, the book unlocks automatically once it’s confirmed; otherwise nothing was taken.</>;
          break;
        }
        heading = "Waiting for payment confirmation";
        body = <>The book unlocks as soon as the payment is confirmed. This page updates by itself.</>;
        waiting = true;
        break;
      case "failed":
        heading = "The payment didn’t go through";
        body = <>Nothing was charged and the book wasn’t added. You can try again from the book page.</>;
        break;
      case "refunded":
        heading = "This order was refunded";
        body = <>The book is no longer in your library.</>;
        break;
      default:
        heading = "Checkout cancelled";
        body = <>Nothing was charged. The free preview is still available.</>;
    }
  } else {
    switch (s.status) {
      case "active":
      case "trialing":
      case "past_due":
        heading = "Your membership is active";
        body = <>You can read every book in “{s.title}”{s.currentPeriodEnd ? ` until ${formatDate(s.currentPeriodEnd)}, renewing automatically` : ""}.</>;
        break;
      case "incomplete":
        heading = "Waiting for payment confirmation";
        body = <>Your membership starts as soon as the payment is confirmed. This page updates by itself.</>;
        waiting = true;
        break;
      default:
        heading = "No membership was started";
        body = <>Nothing was charged. You can try again whenever you like.</>;
    }
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      {waiting ? <meta httpEquiv="refresh" content="3" /> : null}
      {test ? (
        <p className="mb-4 rounded-xl bg-parchment px-3 py-2 text-sm" data-testid="sandbox-note">
          Test checkout ({s.provider} sandbox): no real money was involved.
        </p>
      ) : null}
      <section className="card p-6" aria-labelledby="ret-title">
        <h1 id="ret-title" className="text-3xl" data-testid="checkout-status">
          {heading}
        </h1>
        <p className="mt-3">{body}</p>
        {s.kind === "order" ? <p className="mt-2 text-sm text-muted">Order total: {formatPrice(s.totalCents, s.currency)}</p> : null}
        <div className="mt-6 flex flex-wrap gap-2">
          {s.kind === "order" ? (
            <Link href={`/books/${s.slug}`} className="btn btn-primary">
              Back to the book
            </Link>
          ) : null}
          <Link href="/library" className={s.kind === "order" ? "btn btn-secondary" : "btn btn-primary"}>
            My library
          </Link>
        </div>
      </section>
    </div>
  );
}
