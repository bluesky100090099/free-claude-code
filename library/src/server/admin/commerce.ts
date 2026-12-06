import "server-only";
import { and, count, desc, eq, gte, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db/client";
import { books, downloads, orderItems, orders, paymentEvents, subscriptionPlans, subscriptions, users, coupons } from "@/server/db/schema";
import { enabledProvider } from "@/server/payments/registry";
import { audit } from "./audit";
import { AdminInputError } from "./errors";
import type { Admin } from "./guard";

/*
 * Admin views of orders and memberships. Nothing here can mark an order or membership as
 * paid: paid state comes only from verified payment events (and the database refuses
 * anything else). The one write is a refund REQUEST to the provider, which is logged.
 */

const PAGE = 50;
const ORDER_STATUSES = ["pending", "paid", "failed", "canceled", "refunded"] as const;
const SUB_STATUSES = ["incomplete", "trialing", "active", "past_due", "canceled", "expired"] as const;

export async function listOrders(opts: { status?: string; page?: number } = {}) {
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const status = (ORDER_STATUSES as readonly string[]).includes(opts.status ?? "") ? (opts.status as (typeof ORDER_STATUSES)[number]) : undefined;
  const where = status ? eq(orders.status, status) : undefined;
  const [rows, [{ n }]] = await Promise.all([
    db
      .select({ id: orders.id, status: orders.status, provider: orders.provider, totalCents: orders.totalCents, currency: orders.currency, createdAt: orders.createdAt, paidAt: orders.paidAt, email: users.email, userId: users.id, title: books.title })
      .from(orders)
      .innerJoin(users, eq(users.id, orders.userId))
      .leftJoin(orderItems, eq(orderItems.orderId, orders.id))
      .leftJoin(books, eq(books.id, orderItems.bookId))
      .where(where)
      .orderBy(desc(orders.createdAt))
      .limit(PAGE)
      .offset((page - 1) * PAGE),
    db.select({ n: count() }).from(orders).where(where),
  ]);
  return { rows, total: n, page, pages: Math.max(1, Math.ceil(n / PAGE)), status };
}

export async function orderDetail(orderId: string) {
  if (!/^[0-9a-f-]{36}$/.test(orderId)) return null;
  const [o] = await db
    .select({ order: orders, email: users.email, name: users.name })
    .from(orders)
    .innerJoin(users, eq(users.id, orders.userId))
    .where(eq(orders.id, orderId));
  if (!o) return null;
  const items = await db
    .select({ bookId: orderItems.bookId, priceCents: orderItems.priceCents, currency: orderItems.currency, title: books.title, slug: books.slug })
    .from(orderItems)
    .innerJoin(books, eq(books.id, orderItems.bookId))
    .where(eq(orderItems.orderId, orderId));
  const [events, [dl]] = await Promise.all([
    db
      .select()
      .from(paymentEvents)
      .where(or(eq(paymentEvents.orderId, orderId), sql`${paymentEvents.payload}->'data'->>'orderId' = ${orderId}`))
      .orderBy(desc(paymentEvents.processedAt)),
    items.length
      ? db.select({ n: count() }).from(downloads).where(and(eq(downloads.userId, o.order.userId), inArray(downloads.bookId, items.map((i) => i.bookId))))
      : Promise.resolve([{ n: 0 }]),
  ]);
  const [coupon] = o.order.couponId ? await db.select({ code: coupons.code }).from(coupons).where(eq(coupons.id, o.order.couponId)) : [];
  return { ...o, items, events, downloads: dl.n, couponCode: coupon?.code ?? null };
}

/**
 * Ask the provider to refund a paid order. The order changes only when the provider's
 * refund event is verified and applied; the request and its result are both logged.
 */
export async function refundOrder(admin: Admin, orderId: string, ctx: { ip?: string | null; host: string | null }): Promise<"refunded" | "requested"> {
  const d = await orderDetail(orderId);
  if (!d) throw new AdminInputError("Order not found.");
  const o = d.order;
  if (o.status !== "paid") throw new AdminInputError(`Only paid orders can be refunded (this one is ${o.status}).`);
  const provider = enabledProvider(o.provider, ctx.host);
  if (!provider || !o.providerRef) {
    throw new AdminInputError(o.provider === "sandbox" ? "Test refunds only work on the local development server." : "Refunds for this payment provider aren’t available here yet.");
  }
  const title = d.items.map((i) => i.title).join(", ");
  let result: { outcome: string; reason?: string };
  try {
    result = await provider.requestRefund({ id: o.id, providerRef: o.providerRef, totalCents: o.totalCents, currency: o.currency });
  } catch (e) {
    result = { outcome: "error", reason: (e as Error).message };
  }
  const [after] = await db.select({ status: orders.status }).from(orders).where(eq(orders.id, o.id));
  const done = after?.status === "refunded";
  // Real providers confirm refunds later, by webhook; access ends only then.
  const requested = !done && result.outcome === "requested";
  await audit(
    admin,
    {
      action: done ? "order.refunded" : requested ? "order.refund_requested" : "order.refund_failed",
      targetType: "order",
      targetId: o.id,
      summary: done ? `Refunded order for “${title}” (${d.email})` : requested ? `Refund requested for “${title}” (${d.email})` : `Refund failed for “${title}” (${d.email})`,
      details: { provider: o.provider, totalCents: o.totalCents, currency: o.currency, result, downloadsBeforeRefund: d.downloads },
    },
    { ip: ctx.ip },
  );
  if (requested) return "requested";
  if (!done) throw new AdminInputError(`The refund wasn’t confirmed (${result.reason ?? result.outcome}). Nothing changed.`);
  return "refunded";
}

export async function listMemberships(opts: { status?: string; page?: number } = {}) {
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const status = (SUB_STATUSES as readonly string[]).includes(opts.status ?? "") ? (opts.status as (typeof SUB_STATUSES)[number]) : undefined;
  const where = status ? eq(subscriptions.status, status) : undefined;
  const [rows, [{ n }]] = await Promise.all([
    db
      .select({ id: subscriptions.id, status: subscriptions.status, provider: subscriptions.provider, currentPeriodEnd: subscriptions.currentPeriodEnd, cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd, createdAt: subscriptions.createdAt, email: users.email, userId: users.id, plan: subscriptionPlans.name })
      .from(subscriptions)
      .innerJoin(users, eq(users.id, subscriptions.userId))
      .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
      .where(where)
      .orderBy(desc(subscriptions.createdAt))
      .limit(PAGE)
      .offset((page - 1) * PAGE),
    db.select({ n: count() }).from(subscriptions).where(where),
  ]);
  return { rows, total: n, page, pages: Math.max(1, Math.ceil(n / PAGE)), status };
}

export async function membershipDetail(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [m] = await db
    .select({ sub: subscriptions, email: users.email, name: users.name, plan: subscriptionPlans.name, interval: subscriptionPlans.interval })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(eq(subscriptions.id, id));
  if (!m) return null;
  const events = await db
    .select()
    .from(paymentEvents)
    .where(or(eq(paymentEvents.subscriptionId, id), sql`${paymentEvents.payload}->'data'->>'subscriptionId' = ${id}`))
    .orderBy(desc(paymentEvents.processedAt));
  return { ...m, events };
}

type Money = { currency: string; cents: number; count: number };

/**
 * Sales figures from verified payment events and orders. Test (sandbox) figures are kept
 * apart from real ones so they are never mistaken for income.
 */
export async function salesTotals(now = new Date()) {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const isTest = (p: string) => p === "sandbox";
  const sums = (where: SQL | undefined, dateCol: typeof orders.paidAt | typeof orders.refundedAt) =>
    db
      .select({ provider: orders.provider, currency: orders.currency, cents: sql<number>`coalesce(sum(${orders.totalCents}), 0)::int`, count: count(), recent: sql<number>`coalesce(sum(${orders.totalCents}) filter (where ${dateCol} >= ${since}), 0)::int` })
      .from(orders)
      .where(where)
      .groupBy(orders.provider, orders.currency);
  const [paid, refunded, membershipPayments, liveMembers] = await Promise.all([
    sums(inArray(orders.status, ["paid", "refunded"]), orders.paidAt),
    sums(eq(orders.status, "refunded"), orders.refundedAt),
    db
      .select({
        provider: paymentEvents.provider,
        currency: sql<string>`${paymentEvents.payload}->'data'->>'currency'`,
        cents: sql<number>`coalesce(sum((${paymentEvents.payload}->'data'->>'amountCents')::int), 0)::int`,
        count: count(),
      })
      .from(paymentEvents)
      .where(and(eq(paymentEvents.outcome, "processed"), inArray(paymentEvents.type, ["membership.activated", "membership.renewed"])))
      .groupBy(paymentEvents.provider, sql`${paymentEvents.payload}->'data'->>'currency'`),
    db
      .select({ provider: subscriptions.provider, n: count() })
      .from(subscriptions)
      .where(and(inArray(subscriptions.status, ["active", "trialing", "past_due"]), gte(subscriptions.currentPeriodEnd, now)))
      .groupBy(subscriptions.provider),
  ]);
  const group = (test: boolean) => {
    const pick = <T extends { provider: string }>(rows: T[]) => rows.filter((r) => isTest(r.provider) === test);
    const money = (rows: { currency: string; cents: number; count: number }[]): Money[] => {
      const by = new Map<string, Money>();
      for (const r of rows) {
        const m = by.get(r.currency) ?? { currency: r.currency, cents: 0, count: 0 };
        m.cents += Number(r.cents);
        m.count += Number(r.count);
        by.set(r.currency, m);
      }
      return [...by.values()];
    };
    return {
      bookSales: money(pick(paid)),
      bookSalesLast30Days: money(pick(paid).map((r) => ({ ...r, cents: r.recent, count: 0 }))),
      refunds: money(pick(refunded)),
      membershipPayments: money(pick(membershipPayments)),
      liveBilledMembers: pick(liveMembers.filter((r) => r.provider !== "manual")).reduce((a, r) => a + Number(r.n), 0),
    };
  };
  return { real: group(false), test: group(true), manualMembers: liveMembers.filter((r) => r.provider === "manual").reduce((a, r) => a + Number(r.n), 0) };
}
