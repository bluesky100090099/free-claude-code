import "server-only";
import { eq } from "drizzle-orm";
import { formatDate, formatPrice } from "@/lib/format";
import { db } from "@/server/db/client";
import { books, orderItems, orders, subscriptionPlans, subscriptions, users } from "@/server/db/schema";
import { sendEmail } from "@/server/email";
import { paymentNoticeMessage, type ReceiptLine } from "@/server/email/templates";
import { logEvent } from "@/server/observability/log";
import type { PaymentEnvelope } from "./events";

const appOrigin = () => new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
const PROVIDER_NAMES: Record<string, string> = { paddle: "Paddle", paypal: "PayPal", sandbox: "Test sandbox", manual: "The library" };

function isTest(provider: string) {
  if (provider === "sandbox") return true;
  const mode = (process.env.PAYMENTS_MODE ?? "test").toLowerCase();
  return !(mode === "live" && (process.env.PAYMENTS_LIVE_APPROVED ?? "").toLowerCase() === "true");
}

function providerNote(provider: string): string[] {
  return provider === "paddle" ? ["Paddle, our payment reseller, emails you its own receipt or invoice for this payment. Your card statement shows Paddle."] : [];
}

/**
 * Email the reader about a payment event that was just processed for the first time
 * (applyPaymentEvent returned "processed"; duplicates and rejected events never reach this).
 * Best effort: a failure is logged and never undoes or retries the payment.
 */
export async function sendPaymentNotice(provider: string, env: PaymentEnvelope): Promise<void> {
  try {
    const msg = "orderId" in env.data ? await orderNotice(provider, env) : await membershipNotice(provider, env);
    if (msg) await sendEmail(msg);
  } catch (e) {
    logEvent("error", "payment_notice_failed", { provider, type: env.data.type, error: e });
  }
}

async function orderNotice(provider: string, env: PaymentEnvelope) {
  const d = env.data;
  if (!("orderId" in d) || (d.type !== "checkout.paid" && d.type !== "order.refunded")) return null;
  const [order] = await db.select().from(orders).where(eq(orders.id, d.orderId));
  if (!order) return null;
  const [user] = await db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, order.userId));
  if (!user) return null;
  const items = await db.select({ title: books.title, slug: books.slug }).from(orderItems).innerJoin(books, eq(books.id, orderItems.bookId)).where(eq(orderItems.orderId, order.id));
  const titles = items.map((i) => i.title).join(", ");
  const lines: ReceiptLine[] = [
    { label: "Order", value: order.id.slice(0, 8).toUpperCase() },
    { label: items.length > 1 ? "Books" : "Book", value: titles },
    ...(order.discountCents > 0 ? [{ label: "Discount", value: `−${formatPrice(order.discountCents, order.currency)}` }] : []),
    { label: d.type === "checkout.paid" ? "Paid" : "Refunded", value: formatPrice(order.totalCents, order.currency) },
    { label: "Date", value: formatDate(d.type === "checkout.paid" ? (order.paidAt ?? new Date()) : (order.refundedAt ?? new Date())) },
    { label: "Paid with", value: PROVIDER_NAMES[provider] ?? provider },
  ];
  const test = isTest(provider);
  if (d.type === "checkout.paid") {
    return paymentNoticeMessage({
      to: user.email,
      name: user.name,
      subject: `Your receipt: ${titles}`,
      title: "Thank you for your purchase",
      intro: [`${titles} ${items.length > 1 ? "are" : "is"} now in your library. You can read online and, where the book allows it, download it.`],
      lines,
      outro: [...providerNote(provider), "Your purchases and downloads are listed under Account → Purchases."],
      action: { label: "Open my library", url: `${appOrigin()}/library` },
      test,
    });
  }
  return paymentNoticeMessage({
    to: user.email,
    name: user.name,
    subject: `Refund confirmed: ${titles}`,
    title: "Your refund is confirmed",
    intro: ["Your refund has been processed. Online reading and new downloads of this book have ended; copies you already downloaded stay on your device."],
    lines,
    outro: ["Refunds usually reach your account within 5–10 business days, depending on your bank or payment method."],
    test,
  });
}

async function membershipNotice(provider: string, env: PaymentEnvelope) {
  const d = env.data;
  if (!("subscriptionId" in d)) return null;
  const [row] = await db
    .select({ sub: subscriptions, plan: subscriptionPlans.name, email: users.email, name: users.name })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .where(eq(subscriptions.id, d.subscriptionId));
  if (!row) return null;
  const { sub } = row;
  const price = sub.priceCents != null && sub.currency ? formatPrice(sub.priceCents, sub.currency) : "";
  const until = sub.currentPeriodEnd ? formatDate(sub.currentPeriodEnd) : "";
  const base = { to: row.email, name: row.name, test: isTest(provider) };
  const account = { label: "Manage membership", url: `${appOrigin()}/account` };
  const lines = (extra: ReceiptLine[]): ReceiptLine[] => [{ label: "Plan", value: row.plan }, ...extra, { label: "Paid with", value: PROVIDER_NAMES[provider] ?? provider }];
  switch (d.type) {
    case "membership.activated":
      return paymentNoticeMessage({ ...base, subject: `Welcome to ${row.plan}`, title: "Your membership has started", intro: ["Every book included in your plan is now open to you."], lines: lines([{ label: "Paid", value: price }, { label: "Renews on", value: until }]), outro: [...providerNote(provider), "You can cancel at any time from your account; you keep access until the end of the paid period."], action: account });
    case "membership.renewed":
      return paymentNoticeMessage({ ...base, subject: `Membership renewed: ${row.plan}`, title: "Your membership was renewed", intro: ["Thank you for staying with us."], lines: lines([{ label: "Paid", value: price }, { label: "Next renewal", value: until }]), outro: providerNote(provider), action: account });
    case "membership.payment_failed":
      return paymentNoticeMessage({ ...base, subject: `Payment problem with your ${row.plan} membership`, title: "We couldn’t take your membership payment", intro: ["Your payment provider will try again. Please check that your payment method is up to date to keep your access."], lines: lines([{ label: "Amount due", value: price }]), outro: [], action: account });
    case "membership.cancel_scheduled":
      return paymentNoticeMessage({ ...base, subject: `Membership cancellation confirmed`, title: "Your membership won’t renew", intro: [`You keep access until ${until || "the end of the paid period"}. Nothing more will be charged.`], lines: lines([{ label: "Access until", value: until }]), outro: [], action: account });
    case "membership.ended":
      return paymentNoticeMessage({ ...base, subject: `Your ${row.plan} membership has ended`, title: "Your membership has ended", intro: ["Books you bought stay in your library. You can join again at any time."], lines: lines([]), outro: [], action: { label: "Visit the library", url: `${appOrigin()}/store` } });
    default:
      return null;
  }
}
