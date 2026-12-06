import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { isSubscriptionLive } from "@/domain/entitlements";
import { db } from "@/server/db/client";
import { applyCoupon, COUPON_CODE, couponMessage, normaliseCode, type CouponRule } from "@/domain/coupons";
import { books, couponBooks, coupons, entitlements, orderItems, orders, subscriptionPlans, subscriptions } from "@/server/db/schema";
import { rateLimit } from "@/server/rate-limit";
import { enabledProvider, providerFor } from "./registry";
import { supportsCurrency, type PaymentProvider } from "./provider";
import { emitSandboxEvent } from "./sandbox";

/** A reason checkout can't go ahead, worded for the reader. */
export class CheckoutError extends Error {}

export const CHECKOUT_TTL_MS = 30 * 60 * 1000;
const CHECKOUT_LIMIT = { count: 20, windowSeconds: 3600 };

/** Abandon pending orders and unfinished memberships older than the checkout window. */
export async function expireStaleCheckouts(now = new Date()) {
  await db.update(orders).set({ status: "canceled", updatedAt: now }).where(and(eq(orders.status, "pending"), lt(orders.expiresAt, now)));
  await db
    .update(subscriptions)
    .set({ status: "expired", updatedAt: now })
    .where(and(eq(subscriptions.status, "incomplete"), lt(subscriptions.createdAt, new Date(now.getTime() - CHECKOUT_TTL_MS))));
}

function requireProvider(host: string | null, preferred: string | null | undefined, need: "oneTime" | "subscriptions", currency: string): PaymentProvider {
  const provider = providerFor(host, preferred);
  if (!provider) throw new CheckoutError("Checkout isn’t open yet.");
  if (preferred && provider.id !== preferred) throw new CheckoutError("That payment option isn’t available.");
  if (!provider.capabilities[need]) throw new CheckoutError(need === "subscriptions" ? `Memberships can’t be paid with ${provider.id === "paypal" ? "PayPal directly" : "this option"}. Choose another payment option.` : "This payment option can’t be used for this purchase.");
  if (!supportsCurrency(provider, currency)) throw new CheckoutError(`This payment option doesn’t accept ${currency}. Choose another payment option.`);
  return provider;
}

async function limit(userId: string) {
  if (!(await rateLimit(`checkout:${userId}`, CHECKOUT_LIMIT.count, CHECKOUT_LIMIT.windowSeconds))) {
    throw new CheckoutError("Too many checkout attempts. Please try again in a while.");
  }
}

/** Does this reader already have the book through a purchase or a grant? */
export async function ownsBook(userId: string, bookId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: entitlements.id })
    .from(entitlements)
    .where(and(eq(entitlements.userId, userId), eq(entitlements.bookId, bookId), isNull(entitlements.revokedAt)))
    .limit(1);
  return Boolean(row);
}

/** Start (or resume) buying one book, optionally with a discount code. Returns where to send the reader. */
export async function startBookCheckout(
  userId: string,
  bookId: string,
  host: string | null,
  now = new Date(),
  providerId?: string | null,
  couponCode?: string | null,
): Promise<{ url: string; orderId: string }> {
  const [book] = await db.select().from(books).where(eq(books.id, bookId));
  if (!book || book.status !== "published") throw new CheckoutError("This book isn’t available.");
  const provider = requireProvider(host, providerId, "oneTime", book.currency);
  if (!book.purchasable) throw new CheckoutError("This book isn’t sold individually.");
  if (book.priceCents === 0) throw new CheckoutError("This book is free: you can read it without buying it.");
  if (await ownsBook(userId, bookId)) throw new CheckoutError("This book is already in your library.");
  // The limit also bounds how fast anyone can guess discount codes.
  await limit(userId);
  await expireStaleCheckouts(now);
  const code = couponCode ? normaliseCode(couponCode) : "";
  const coupon = code ? await findCoupon(code) : null;

  // A second click resumes the reader's open checkout for the same book (and the same code).
  const [open] = await db
    .select({ id: orders.id, ref: orders.providerRef, couponId: orders.couponId })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .where(and(eq(orders.userId, userId), eq(orders.status, "pending"), eq(orders.provider, provider.id), eq(orderItems.bookId, bookId)))
    .orderBy(desc(orders.createdAt))
    .limit(1);
  if (open) {
    const resume = open.ref && open.couponId === (coupon?.id ?? null) ? provider.resumeUrl(open.ref) : null;
    if (resume) return { url: resume, orderId: open.id };
    // Different code, or a checkout link that can't be reopened: close the old attempt.
    await db.update(orders).set({ status: "canceled", updatedAt: now }).where(and(eq(orders.id, open.id), eq(orders.status, "pending")));
  }

  // Reserve the order (and the code's use) first, under a lock on the coupon row, so two
  // simultaneous checkouts can't both take the last use. The provider is called afterwards.
  const orderId = randomUUID();
  const { totalCents, discountCents } = await db.transaction(async (tx) => {
    let discount = 0;
    if (coupon) {
      await tx.select({ id: coupons.id }).from(coupons).where(eq(coupons.id, coupon.id)).for("update");
      const usage = await couponUsage(tx, coupon.id, userId, now);
      const result = applyCoupon(coupon, { id: book.id, priceCents: book.priceCents, currency: book.currency }, usage, now);
      if (!result.ok) throw new CheckoutError(couponMessage(result.reason));
      discount = result.discountCents;
    }
    const total = book.priceCents - discount;
    await tx.insert(orders).values({
      id: orderId,
      userId,
      status: "pending",
      provider: provider.id,
      totalCents: total,
      currency: book.currency,
      couponId: coupon?.id ?? null,
      discountCents: discount,
      expiresAt: new Date(now.getTime() + CHECKOUT_TTL_MS),
    });
    await tx.insert(orderItems).values({ orderId, bookId, priceCents: book.priceCents, currency: book.currency });
    return { totalCents: total, discountCents: discount };
  });

  let session: Awaited<ReturnType<PaymentProvider["createBookCheckout"]>>;
  try {
    session = await provider.createBookCheckout({ orderId, amountCents: totalCents, currency: book.currency, title: discountCents ? `${book.title} (discount applied)` : book.title });
  } catch (e) {
    // The provider never opened a checkout: remove the reservation (and with it the code's use),
    // so a failed attempt leaves no order behind.
    await db.delete(orders).where(and(eq(orders.id, orderId), eq(orders.status, "pending"), isNull(orders.providerRef)));
    throw e;
  }
  await db.update(orders).set({ providerRef: session.providerRef, updatedAt: new Date() }).where(eq(orders.id, orderId));
  return { url: session.url, orderId };
}

type CouponRow = CouponRule & { id: string };

/** An active-or-not coupon by code; unknown codes get the same message as invalid ones. */
async function findCoupon(code: string): Promise<CouponRow> {
  if (!COUPON_CODE.test(code)) throw new CheckoutError(couponMessage("unknown"));
  const [c] = await db.select().from(coupons).where(eq(coupons.code, code));
  if (!c || !c.active) throw new CheckoutError(couponMessage("unknown"));
  const bookIds = c.scope === "selected_books" ? (await db.select({ id: couponBooks.bookId }).from(couponBooks).where(eq(couponBooks.couponId, c.id))).map((r) => r.id) : [];
  return { ...c, bookIds };
}

/** Uses that count against a code: paid orders and checkouts still open. Refunded or abandoned ones don't. */
async function couponUsage(tx: Pick<typeof db, "select">, couponId: string, userId: string, now: Date) {
  const counted = and(eq(orders.couponId, couponId), or(eq(orders.status, "paid"), and(eq(orders.status, "pending"), gt(orders.expiresAt, now))));
  const [row] = await tx
    .select({ total: sql<number>`count(*)::int`, byReader: sql<number>`(count(*) filter (where ${orders.userId} = ${userId}))::int` })
    .from(orders)
    .where(counted);
  return { total: row?.total ?? 0, byReader: row?.byReader ?? 0 };
}

/** The reader's memberships, in the shape the access rules use. */
async function membershipsOf(userId: string) {
  return db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).orderBy(desc(subscriptions.createdAt));
}

export function liveMembership<T extends { status: (typeof subscriptions.$inferSelect)["status"]; currentPeriodEnd: Date | null }>(subs: T[], now = new Date()): T | undefined {
  return subs.find((s) => isSubscriptionLive({ status: s.status, currentPeriodEnd: s.currentPeriodEnd, plan: { scope: "all_eligible", allowsDownloads: false, bookIds: [] } }, now));
}

/** Start (or resume) a membership checkout. */
export async function startMembershipCheckout(userId: string, planId: string, host: string | null, now = new Date(), providerId?: string | null): Promise<{ url: string; subscriptionId: string }> {
  const [plan] = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, planId));
  if (!plan || !plan.active) throw new CheckoutError("This membership plan isn’t available.");
  const provider = requireProvider(host, providerId, "subscriptions", plan.currency);
  if (plan.priceCents <= 0) throw new CheckoutError("This membership plan has no price set.");
  await expireStaleCheckouts(now);
  const subs = await membershipsOf(userId);
  if (liveMembership(subs, now)) throw new CheckoutError("You already have a membership.");
  await limit(userId);

  const open = subs.find((s) => s.status === "incomplete" && s.planId === planId && s.provider === provider.id && s.providerRef);
  const resume = open?.providerRef ? provider.resumeUrl(open.providerRef) : null;
  if (open && resume) return { url: resume, subscriptionId: open.id };

  const subscriptionId = randomUUID();
  const session = await provider.createMembershipCheckout({ subscriptionId, amountCents: plan.priceCents, currency: plan.currency, planName: plan.name, interval: plan.interval, intervalCount: plan.intervalCount });
  await db.insert(subscriptions).values({
    id: subscriptionId,
    userId,
    planId,
    status: "incomplete",
    provider: provider.id,
    providerRef: session.providerRef,
    priceCents: plan.priceCents,
    currency: plan.currency,
  });
  return { url: session.url, subscriptionId };
}

/** Ask the provider to end the reader's membership at the end of the paid period. */
export async function cancelMembershipAtPeriodEnd(userId: string, subscriptionId: string, host: string | null, now = new Date()) {
  const [sub] = await db.select().from(subscriptions).where(and(eq(subscriptions.id, subscriptionId), eq(subscriptions.userId, userId)));
  if (!sub) throw new CheckoutError("Membership not found.");
  if (sub.provider === "manual") throw new CheckoutError("This membership was given to you by the library and ends on its own.");
  if (!liveMembership([sub], now) || !["active", "trialing", "past_due"].includes(sub.status)) throw new CheckoutError("This membership isn’t active.");
  if (sub.cancelAtPeriodEnd) return;
  const provider = enabledProvider(sub.provider, host);
  if (!provider || !sub.providerRef) throw new CheckoutError("Membership changes aren’t available right now.");
  try {
    await provider.requestCancelAtPeriodEnd({ id: sub.id, providerRef: sub.providerRef, providerSubscriptionRef: sub.providerSubscriptionRef });
  } catch {
    throw new CheckoutError("The payment provider couldn’t be reached. Please try again later.");
  }
}

// ─── Sandbox test controls ─────────────────────────────────────────────────────────────

export type SandboxCheckout =
  | { kind: "order"; id: string; ref: string; status: string; expired: boolean; totalCents: number; currency: string; title: string }
  | { kind: "membership"; id: string; ref: string; status: string; expired: boolean; totalCents: number; currency: string; title: string };

/** A sandbox checkout that belongs to this reader (null otherwise, so callers answer 404). */
export async function sandboxCheckoutFor(userId: string, ref: string, now = new Date()): Promise<SandboxCheckout | null> {
  if (!/^(cs|sub)_sbx_[0-9a-f-]{36}$/.test(ref)) return null;
  const [order] = await db
    .select({ id: orders.id, status: orders.status, expiresAt: orders.expiresAt, totalCents: orders.totalCents, currency: orders.currency, title: books.title })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .innerJoin(books, eq(books.id, orderItems.bookId))
    .where(and(eq(orders.provider, "sandbox"), eq(orders.providerRef, ref), eq(orders.userId, userId)));
  if (order) {
    return { kind: "order", id: order.id, ref, status: order.status, expired: Boolean(order.expiresAt && order.expiresAt < now), totalCents: order.totalCents, currency: order.currency, title: order.title };
  }
  const [sub] = await db
    .select({ id: subscriptions.id, status: subscriptions.status, createdAt: subscriptions.createdAt, priceCents: subscriptions.priceCents, currency: subscriptions.currency, title: subscriptionPlans.name })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(and(eq(subscriptions.provider, "sandbox"), eq(subscriptions.providerRef, ref), eq(subscriptions.userId, userId)));
  if (sub) {
    return { kind: "membership", id: sub.id, ref, status: sub.status, expired: sub.createdAt.getTime() + CHECKOUT_TTL_MS < now.getTime(), totalCents: sub.priceCents ?? 0, currency: sub.currency ?? "USD", title: sub.title };
  }
  return null;
}

function addInterval(start: Date, interval: "month" | "year", count: number): Date {
  const d = new Date(start);
  if (interval === "year") d.setUTCFullYear(d.getUTCFullYear() + count);
  else d.setUTCMonth(d.getUTCMonth() + count);
  return d;
}

/** Simulate the reader's choice on the sandbox checkout page by emitting a signed event. */
export async function simulateSandboxCheckout(userId: string, ref: string, outcome: "success" | "failure" | "cancel", host: string | null, now = new Date()) {
  const provider = enabledProvider("sandbox", host);
  if (!provider) throw new CheckoutError("Test checkout isn’t available.");
  const c = await sandboxCheckoutFor(userId, ref, now);
  if (!c) throw new CheckoutError("Checkout not found.");
  const open = c.kind === "order" ? c.status === "pending" : c.status === "incomplete";
  if (!open) throw new CheckoutError("This checkout is already finished.");
  if (c.expired) throw new CheckoutError("This checkout has expired. Start again from the book page.");

  if (c.kind === "order") {
    if (outcome === "success") return emitSandboxEvent({ type: "checkout.paid", orderId: c.id, ref, amountCents: c.totalCents, currency: c.currency });
    return emitSandboxEvent({ type: outcome === "failure" ? "checkout.failed" : "checkout.canceled", orderId: c.id, ref });
  }
  if (outcome !== "success") return emitSandboxEvent({ type: "membership.checkout_closed", subscriptionId: c.id, ref, reason: outcome === "failure" ? "failed" : "canceled" });
  const [row] = await db
    .select({ interval: subscriptionPlans.interval, count: subscriptionPlans.intervalCount })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(eq(subscriptions.id, c.id));
  return emitSandboxEvent({
    type: "membership.activated",
    subscriptionId: c.id,
    ref,
    amountCents: c.totalCents,
    currency: c.currency,
    periodStart: now.toISOString(),
    periodEnd: addInterval(now, row.interval, row.count).toISOString(),
  });
}

/** Sandbox stand-ins for what a real provider does on its own schedule. */
export async function simulateSandboxMembership(userId: string, subscriptionId: string, action: "renew" | "fail" | "end", host: string | null, now = new Date()) {
  const provider = enabledProvider("sandbox", host);
  if (!provider) throw new CheckoutError("Test controls aren’t available.");
  const [sub] = await db
    .select({ s: subscriptions, interval: subscriptionPlans.interval, count: subscriptionPlans.intervalCount })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(and(eq(subscriptions.id, subscriptionId), eq(subscriptions.userId, userId), eq(subscriptions.provider, "sandbox")));
  if (!sub?.s.providerRef) throw new CheckoutError("Membership not found.");
  const ref = sub.s.providerRef;
  if (action === "fail") return emitSandboxEvent({ type: "membership.payment_failed", subscriptionId, ref });
  if (action === "end") return emitSandboxEvent({ type: "membership.ended", subscriptionId, ref, endedAt: now.toISOString() });
  if (sub.s.cancelAtPeriodEnd) throw new CheckoutError("This membership is set to end, so it won’t renew.");
  const from = sub.s.currentPeriodEnd ?? now;
  return emitSandboxEvent({ type: "membership.renewed", subscriptionId, ref, amountCents: sub.s.priceCents ?? 0, currency: sub.s.currency ?? "USD", periodEnd: addInterval(from, sub.interval, sub.count).toISOString() });
}

/** What the return page shows. Reads only; it never changes access. */
export async function checkoutStatus(userId: string, q: { order?: string; membership?: string }) {
  const uuid = /^[0-9a-f-]{36}$/;
  if (q.order && uuid.test(q.order)) {
    const [o] = await db
      .select({ id: orders.id, status: orders.status, provider: orders.provider, totalCents: orders.totalCents, currency: orders.currency, title: books.title, slug: books.slug })
      .from(orders)
      .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
      .innerJoin(books, eq(books.id, orderItems.bookId))
      .where(and(eq(orders.id, q.order), eq(orders.userId, userId)));
    return o ? ({ kind: "order", ...o } as const) : null;
  }
  if (q.membership && uuid.test(q.membership)) {
    const [m] = await db
      .select({ id: subscriptions.id, status: subscriptions.status, provider: subscriptions.provider, currentPeriodEnd: subscriptions.currentPeriodEnd, title: subscriptionPlans.name })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
      .where(and(eq(subscriptions.id, q.membership), eq(subscriptions.userId, userId)));
    return m ? ({ kind: "membership", ...m } as const) : null;
  }
  return null;
}

/** Purchase history for the account page. */
export async function purchaseHistory(userId: string) {
  return db
    .select({ id: orders.id, status: orders.status, provider: orders.provider, totalCents: orders.totalCents, discountCents: orders.discountCents, currency: orders.currency, createdAt: orders.createdAt, paidAt: orders.paidAt, refundedAt: orders.refundedAt, title: books.title, slug: books.slug })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .innerJoin(books, eq(books.id, orderItems.bookId))
    .where(and(eq(orders.userId, userId), or(inArray(orders.status, ["paid", "refunded", "failed"]), sql`${orders.status} = 'pending' and ${orders.expiresAt} > now()`)))
    .orderBy(desc(orders.createdAt))
    .limit(100);
}
