import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { entitlements, orderItems, orders, paymentEvents, subscriptions } from "@/server/db/schema";
import type { PaymentEnvelope } from "./events";

export type ProcessResult = { outcome: "processed" | "duplicate" | "rejected"; reason?: string };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
class Rejected extends Error {}
const reject = (reason: string): never => {
  throw new Rejected(reason);
};

/**
 * Apply one verified, provider-neutral payment event. This is the ONLY code that marks an
 * order paid or refunded, creates or restores a purchase entitlement, or activates, extends
 * or ends a billed membership. It runs in one transaction that:
 *   1. sets app.payment_event (the database guards refuse these changes without it);
 *   2. records the event id (a repeat changes nothing: replay protection);
 *   3. checks the event against what we stored at checkout, then applies it.
 * A failed check records the event as `rejected` with the reason and changes nothing else.
 * Callers must verify the event's signature first.
 */
export async function applyPaymentEvent(provider: string, env: PaymentEnvelope, now = new Date()): Promise<ProcessResult> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.payment_event', 'processing', true)`);
    const [ev] = await tx
      .insert(paymentEvents)
      .values({ provider, providerEventId: env.id, type: env.data.type, payload: env })
      .onConflictDoNothing()
      .returning({ id: paymentEvents.id });
    if (!ev) return { outcome: "duplicate" };

    const d = env.data;
    const link = "orderId" in d ? { orderId: d.orderId } : { subscriptionId: d.subscriptionId };
    try {
      await (d.type.startsWith("membership.") ? applyMembership(tx, provider, d, now) : applyOrder(tx, provider, d, now));
      await tx.update(paymentEvents).set(link).where(eq(paymentEvents.id, ev.id));
      return { outcome: "processed" };
    } catch (e) {
      if (!(e instanceof Rejected)) throw e;
      // Checks run before any change, so nothing else was written in this transaction.
      await tx.update(paymentEvents).set({ outcome: "rejected", reason: e.message }).where(eq(paymentEvents.id, ev.id));
      return { outcome: "rejected", reason: e.message };
    }
  });
}

async function applyOrder(tx: Tx, provider: string, d: PaymentEnvelope["data"], now: Date) {
  if (!("orderId" in d)) return reject("unknown_event");
  const [order] = await tx.select().from(orders).where(eq(orders.id, d.orderId)).for("update");
  if (!order) return reject("order_not_found");
  if (order.provider !== provider || order.providerRef !== d.ref) return reject("order_reference_mismatch");

  switch (d.type) {
    case "checkout.paid": {
      if (order.status !== "pending") return reject(`order_not_pending:${order.status}`);
      if (d.amountCents !== order.totalCents || d.currency !== order.currency) return reject("amount_mismatch");
      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
      if (items.length === 0) return reject("order_has_no_items");
      await tx.update(orders).set({ status: "paid", paidAt: now, updatedAt: now }).where(eq(orders.id, order.id));
      for (const item of items) {
        await tx
          .insert(entitlements)
          .values({ userId: order.userId, bookId: item.bookId, source: "purchase", orderId: order.id })
          .onConflictDoUpdate({
            target: [entitlements.userId, entitlements.bookId, entitlements.source],
            set: { revokedAt: null, orderId: order.id },
          });
      }
      return;
    }
    case "checkout.failed":
    case "checkout.canceled": {
      if (order.status !== "pending") return reject(`order_not_pending:${order.status}`);
      await tx.update(orders).set({ status: d.type === "checkout.failed" ? "failed" : "canceled", updatedAt: now }).where(eq(orders.id, order.id));
      return;
    }
    case "order.refunded": {
      if (order.status !== "paid") return reject(`order_not_paid:${order.status}`);
      if (d.amountCents !== order.totalCents || d.currency !== order.currency) return reject("amount_mismatch");
      await tx.update(orders).set({ status: "refunded", refundedAt: now, updatedAt: now }).where(eq(orders.id, order.id));
      await tx
        .update(entitlements)
        .set({ revokedAt: now })
        .where(and(eq(entitlements.orderId, order.id), eq(entitlements.source, "purchase"), sql`${entitlements.revokedAt} is null`));
      return;
    }
    default:
      return reject("unknown_event");
  }
}

async function applyMembership(tx: Tx, provider: string, d: PaymentEnvelope["data"], now: Date) {
  if (!("subscriptionId" in d)) return reject("unknown_event");
  const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.id, d.subscriptionId)).for("update");
  if (!sub) return reject("membership_not_found");
  // The checkout reference, or (after activation) the provider's subscription id.
  if (sub.provider !== provider || (sub.providerRef !== d.ref && (!sub.providerSubscriptionRef || sub.providerSubscriptionRef !== d.ref))) {
    return reject("membership_reference_mismatch");
  }
  const set = (v: Partial<typeof subscriptions.$inferInsert>) => tx.update(subscriptions).set({ ...v, updatedAt: now }).where(eq(subscriptions.id, sub.id));
  const live = ["active", "trialing", "past_due"].includes(sub.status);

  switch (d.type) {
    case "membership.activated": {
      if (sub.status !== "incomplete") return reject(`membership_not_incomplete:${sub.status}`);
      if (d.amountCents !== sub.priceCents || d.currency !== sub.currency) return reject("amount_mismatch");
      const start = new Date(d.periodStart);
      const end = new Date(d.periodEnd);
      if (!(end > start)) return reject("invalid_period");
      await set({ status: "active", currentPeriodStart: start, currentPeriodEnd: end, cancelAtPeriodEnd: false, ...(d.providerSubscriptionRef ? { providerSubscriptionRef: d.providerSubscriptionRef } : {}) });
      return;
    }
    case "membership.checkout_closed": {
      if (sub.status !== "incomplete") return reject(`membership_not_incomplete:${sub.status}`);
      await set({ status: "expired" });
      return;
    }
    case "membership.renewed": {
      if (!live) return reject(`membership_not_live:${sub.status}`);
      if (d.amountCents !== sub.priceCents || d.currency !== sub.currency) return reject("amount_mismatch");
      const end = new Date(d.periodEnd);
      if (!sub.currentPeriodEnd || !(end > sub.currentPeriodEnd)) return reject("invalid_period");
      await set({ status: "active", currentPeriodStart: sub.currentPeriodEnd, currentPeriodEnd: end });
      return;
    }
    case "membership.payment_failed": {
      if (!live) return reject(`membership_not_live:${sub.status}`);
      await set({ status: "past_due" });
      return;
    }
    case "membership.cancel_scheduled": {
      if (!live) return reject(`membership_not_live:${sub.status}`);
      await set({ cancelAtPeriodEnd: true });
      return;
    }
    case "membership.ended": {
      if (sub.status === "expired" || sub.status === "incomplete") return reject(`membership_not_live:${sub.status}`);
      const endedAt = new Date(d.endedAt);
      const end = sub.currentPeriodEnd && sub.currentPeriodEnd < endedAt ? sub.currentPeriodEnd : endedAt;
      await set({ status: "expired", currentPeriodEnd: end });
      return;
    }
    default:
      return reject("unknown_event");
  }
}
