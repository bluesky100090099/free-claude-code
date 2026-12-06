import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getCurrentUser } from "@/server/auth/viewer";
import { db } from "@/server/db/client";
import { orders, subscriptions } from "@/server/db/schema";
import { liveApproved } from "@/server/payments/config";
import { enabledProvider } from "@/server/payments/registry";
import { requestHost } from "@/server/payments/request";
import { PaddleCheckout } from "./PaddleCheckout";

export const metadata: Metadata = { title: "Checkout", robots: { index: false } };

/**
 * Paddle's "default payment link": Paddle.js opens Paddle's own checkout here for the
 * transaction in ?_ptxn. Card details are typed into Paddle's frame, never into our page.
 * Only the reader who started the checkout can open it.
 */
export default async function PaddleCheckoutPage({ searchParams }: PageProps<"/checkout/paddle">) {
  const sp = await searchParams;
  const ptxn = typeof sp._ptxn === "string" ? sp._ptxn : "";
  if (!enabledProvider("paddle", await requestHost())) notFound();
  const viewer = await getCurrentUser();
  if (!viewer) redirect(`/sign-in?next=${encodeURIComponent(`/checkout/paddle?_ptxn=${ptxn}`)}`);
  if (!/^txn_[a-z0-9]{10,60}$/.test(ptxn)) notFound();
  const [order] = await db.select({ id: orders.id }).from(orders).where(and(eq(orders.provider, "paddle"), eq(orders.providerRef, ptxn), eq(orders.userId, viewer.id), eq(orders.status, "pending")));
  const [sub] = order ? [] : await db.select({ id: subscriptions.id }).from(subscriptions).where(and(eq(subscriptions.provider, "paddle"), eq(subscriptions.providerRef, ptxn), eq(subscriptions.userId, viewer.id), eq(subscriptions.status, "incomplete")));
  if (!order && !sub) notFound();
  const successUrl = new URL(order ? `/checkout/return?order=${order.id}` : `/checkout/return?membership=${sub!.id}`, process.env.APP_URL ?? "http://localhost:3000").toString();
  return (
    <div className="mx-auto max-w-xl px-4 py-12 text-center">
      <h1 className="text-4xl text-ink">Secure checkout</h1>
      <p className="mt-3 text-ink-soft">Payment is handled by Paddle, our reseller and merchant of record. Your card details go to Paddle, not to us.</p>
      {!liveApproved() ? (
        <p className="mt-4 rounded-xl bg-parchment px-3 py-2 text-sm" data-testid="test-checkout-note">
          Paddle sandbox: use Paddle’s test card numbers. No real payment is taken.
        </p>
      ) : null}
      <PaddleCheckout token={process.env.PADDLE_CLIENT_TOKEN ?? ""} sandbox={!liveApproved()} transactionId={ptxn} successUrl={successUrl} email={viewer.email} />
    </div>
  );
}
