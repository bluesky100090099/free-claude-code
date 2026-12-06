import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { orders, subscriptions } from "@/server/db/schema";
import { liveApproved } from "./config";
import { paymentEnvelope, type PaymentEventData } from "./events";
import type { PaymentProvider, WebhookVerification } from "./provider";

/**
 * Paddle Billing (merchant of record). Checkout is Paddle's own overlay, opened on our
 * /checkout/paddle page by Paddle.js with the transaction id; card data never touches us.
 *
 * Built against Paddle's public API documentation (developer.paddle.com):
 *  - POST /transactions with non-catalog items (price + product inline) and custom_data;
 *  - webhooks signed with `Paddle-Signature: ts=<unix>;h1=<HMAC-SHA256(secret, "ts:rawBody")>`;
 *  - POST /subscriptions/{id}/cancel with effective_from=next_billing_period;
 *  - POST /adjustments (action=refund, type=full) for refunds; approval arrives by webhook.
 * Test mode uses the sandbox API host. Live mode needs PAYMENTS_LIVE_APPROVED=true.
 * Not yet exercised against a real Paddle account (none exists): see docs/PAYMENTS-SETUP.md.
 */
export const PADDLE_SIGNATURE_HEADER = "paddle-signature";
/** Paddle's SDKs default to a 5-second window; allow a little clock drift. */
export const PADDLE_TOLERANCE_SECONDS = 30;

type Env = Record<string, string | undefined>;
const apiBase = (env: Env = process.env) => (liveApproved(env) ? "https://api.paddle.com" : "https://sandbox-api.paddle.com");
const appOrigin = () => new URL(process.env.APP_URL ?? "http://localhost:3000").origin;

async function paddleFetch<T>(path: string, init: { method: "GET" | "POST" | "PATCH"; body?: unknown }): Promise<T> {
  const key = process.env.PADDLE_API_KEY;
  if (!key) throw new Error("Paddle is not configured.");
  const res = await fetch(`${apiBase()}${path}`, {
    method: init.method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { code?: string; detail?: string } } | null;
  if (!res.ok || !json?.data) {
    // Log the provider's error code only: never request bodies, headers or keys.
    console.error(`[paddle] ${init.method} ${path.split("/")[1]} failed: ${res.status} ${json?.error?.code ?? ""}`);
    throw new Error("The payment provider refused the request.");
  }
  return json.data;
}

export function signPaddle(secret: string, body: string, ts = Math.floor(Date.now() / 1000)): string {
  return `ts=${ts};h1=${createHmac("sha256", secret).update(`${ts}:${body}`).digest("hex")}`;
}

export function verifyPaddleSignature(secret: string, header: string | null, body: string, now = Math.floor(Date.now() / 1000)): { ok: true } | { ok: false; reason: string } {
  if (!header) return { ok: false, reason: "missing" };
  const parts = header.split(";").map((p) => p.split("="));
  const ts = Number(parts.find(([k]) => k === "ts")?.[1]);
  const sigs = parts.filter(([k]) => k === "h1").map(([, v]) => v ?? "");
  if (!Number.isInteger(ts) || sigs.length === 0) return { ok: false, reason: "malformed" };
  if (Math.abs(now - ts) > PADDLE_TOLERANCE_SECONDS) return { ok: false, reason: "expired" };
  const expected = createHmac("sha256", secret).update(`${ts}:${body}`).digest();
  const match = sigs.some((h) => /^[0-9a-f]{64}$/.test(h) && timingSafeEqual(Buffer.from(h, "hex"), expected));
  return match ? { ok: true } : { ok: false, reason: "mismatch" };
}

// ─── Webhook payload (only the fields we use) ───────────────────────────────────────────
type Money = { amount: string; currency_code: string };
type PaddleTxn = {
  id: string;
  status: string;
  origin?: string;
  subscription_id?: string | null;
  currency_code: string;
  custom_data?: Record<string, unknown> | null;
  items?: { quantity: number; price?: { unit_price?: Money } }[];
  billing_period?: { starts_at: string; ends_at: string } | null;
};
type PaddleSub = { id: string; status: string; canceled_at?: string | null; scheduled_change?: { action?: string } | null; custom_data?: Record<string, unknown> | null };
type PaddleAdjustment = { id: string; action: string; type?: string; status: string; transaction_id: string; currency_code: string };

/** The amount we asked Paddle to charge: the item prices we set (tax is Paddle's, on top or included). */
function chargedAmount(t: PaddleTxn): { amountCents: number; currency: string } | null {
  if (!t.items?.length) return null;
  let total = 0;
  for (const it of t.items) {
    const u = it.price?.unit_price;
    if (!u || u.currency_code !== t.currency_code || !/^\d+$/.test(u.amount)) return null;
    total += Number(u.amount) * (it.quantity ?? 1);
  }
  return { amountCents: total, currency: t.currency_code };
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** Map one Paddle notification to our event, or say why it changes nothing here. */
export async function mapPaddleEvent(ev: { event_type: string; data: unknown }): Promise<{ data: PaymentEventData } | { ignore: string }> {
  switch (ev.event_type) {
    case "transaction.completed": {
      const t = ev.data as PaddleTxn;
      const amount = chargedAmount(t);
      if (!amount) return { ignore: "transaction_without_amount" };
      const orderId = str(t.custom_data?.order_id);
      const subscriptionId = str(t.custom_data?.subscription_id);
      if (orderId) return { data: { type: "checkout.paid", orderId, ref: t.id, ...amount } };
      if (subscriptionId && t.subscription_id && t.billing_period && t.origin !== "subscription_recurring") {
        return {
          data: { type: "membership.activated", subscriptionId, ref: t.id, providerSubscriptionRef: t.subscription_id, ...amount, periodStart: t.billing_period.starts_at, periodEnd: t.billing_period.ends_at },
        };
      }
      if (t.subscription_id && t.billing_period) {
        const sub = await bySubscriptionRef(t.subscription_id);
        if (!sub) return { ignore: "unknown_subscription" };
        return { data: { type: "membership.renewed", subscriptionId: sub.id, ref: t.subscription_id, ...amount, periodEnd: t.billing_period.ends_at } };
      }
      return { ignore: "transaction_not_ours" };
    }
    case "transaction.canceled": {
      const t = ev.data as PaddleTxn;
      const orderId = str(t.custom_data?.order_id);
      const subscriptionId = str(t.custom_data?.subscription_id);
      if (orderId) return { data: { type: "checkout.canceled", orderId, ref: t.id } };
      if (subscriptionId) return { data: { type: "membership.checkout_closed", subscriptionId, ref: t.id, reason: "canceled" } };
      return { ignore: "transaction_not_ours" };
    }
    case "subscription.past_due": {
      const s = ev.data as PaddleSub;
      const sub = await bySubscriptionRef(s.id);
      return sub ? { data: { type: "membership.payment_failed", subscriptionId: sub.id, ref: s.id } } : { ignore: "unknown_subscription" };
    }
    case "subscription.updated": {
      const s = ev.data as PaddleSub;
      if (s.scheduled_change?.action !== "cancel") return { ignore: "no_scheduled_cancel" };
      const sub = await bySubscriptionRef(s.id);
      if (!sub) return { ignore: "unknown_subscription" };
      if (sub.cancelAtPeriodEnd) return { ignore: "already_scheduled" };
      return { data: { type: "membership.cancel_scheduled", subscriptionId: sub.id, ref: s.id } };
    }
    case "subscription.canceled": {
      const s = ev.data as PaddleSub;
      const sub = await bySubscriptionRef(s.id);
      if (!sub) return { ignore: "unknown_subscription" };
      return { data: { type: "membership.ended", subscriptionId: sub.id, ref: s.id, endedAt: s.canceled_at ?? new Date().toISOString() } };
    }
    case "adjustment.created":
    case "adjustment.updated": {
      const a = ev.data as PaddleAdjustment;
      // Only approved full refunds and chargebacks remove access; partial refunds and
      // credits are left to the owner (shown in Paddle's dashboard).
      const removesAccess = (a.action === "refund" && a.type === "full") || a.action === "chargeback";
      if (!removesAccess || a.status !== "approved") return { ignore: `adjustment_${a.action}_${a.status}` };
      const [order] = await db.select().from(orders).where(and(eq(orders.provider, "paddle"), eq(orders.providerRef, a.transaction_id)));
      if (!order) return { ignore: "adjustment_not_for_an_order" };
      if (order.currency !== a.currency_code) return { ignore: "adjustment_currency_mismatch" };
      // A full refund returns the whole transaction, so it refunds exactly what was charged.
      return { data: { type: "order.refunded", orderId: order.id, ref: a.transaction_id, amountCents: order.totalCents, currency: order.currency } };
    }
    default:
      return { ignore: `unhandled_${ev.event_type}` };
  }
}

async function bySubscriptionRef(ref: string) {
  const [sub] = await db.select().from(subscriptions).where(and(eq(subscriptions.provider, "paddle"), eq(subscriptions.providerSubscriptionRef, ref)));
  return sub ?? null;
}

export async function verifyPaddleWebhook(req: Request, secret = process.env.PADDLE_WEBHOOK_SECRET ?? ""): Promise<WebhookVerification> {
  if (!secret) return { ok: false, status: 400, reason: "not_configured" };
  const body = await req.text();
  const check = verifyPaddleSignature(secret, req.headers.get(PADDLE_SIGNATURE_HEADER), body);
  if (!check.ok) return { ok: false, status: 400, reason: `signature_${check.reason}` };
  let json: { event_id?: string; event_type?: string; occurred_at?: string; data?: unknown };
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, status: 400, reason: "invalid_json" };
  }
  if (!json.event_id || !json.event_type || !json.data) return { ok: false, status: 400, reason: "invalid_event" };
  const mapped = await mapPaddleEvent({ event_type: json.event_type, data: json.data });
  if ("ignore" in mapped) return { ok: true, ignore: mapped.ignore };
  const created = Math.floor(new Date(json.occurred_at ?? Date.now()).getTime() / 1000);
  const parsed = paymentEnvelope.safeParse({ id: json.event_id, created, data: mapped.data });
  if (!parsed.success) return { ok: false, status: 400, reason: "invalid_event" };
  return { ok: true, envelope: parsed.data };
}

function item(name: string, description: string, amountCents: number, currency: string, billing?: { interval: "month" | "year"; frequency: number }) {
  return {
    quantity: 1,
    price: {
      description,
      name,
      unit_price: { amount: String(amountCents), currency_code: currency },
      ...(billing ? { billing_cycle: billing } : {}),
      product: { name, tax_category: process.env.PADDLE_TAX_CATEGORY || "standard" },
    },
  };
}

export const paddleProvider: PaymentProvider = {
  id: "paddle",
  get label() {
    return liveApproved() ? "Paddle (secure checkout)" : "Paddle sandbox: test payment, no real money";
  },
  get isTest() {
    return !liveApproved();
  },
  // Paddle lists cards, PayPal, Apple Pay and Google Pay for both one-time and recurring
  // payments, showing each only where the currency, country and device allow it.
  capabilities: { oneTime: true, subscriptions: true, currencies: null, methods: "Cards, PayPal, Apple Pay, Google Pay and local methods where Paddle offers them" },
  resumeUrl: (ref) => `/checkout/paddle?_ptxn=${encodeURIComponent(ref)}`,
  async createBookCheckout(o) {
    const t = await paddleFetch<{ id: string }>("/transactions", {
      method: "POST",
      body: {
        items: [item(o.title.slice(0, 150), "Ebook", o.amountCents, o.currency)],
        currency_code: o.currency,
        collection_mode: "automatic",
        custom_data: { order_id: o.orderId },
        checkout: { url: `${appOrigin()}/checkout/paddle` },
      },
    });
    return { providerRef: t.id, url: `/checkout/paddle?_ptxn=${encodeURIComponent(t.id)}` };
  },
  async createMembershipCheckout(o) {
    const t = await paddleFetch<{ id: string }>("/transactions", {
      method: "POST",
      body: {
        items: [item(o.planName.slice(0, 150), "Membership", o.amountCents, o.currency, { interval: o.interval, frequency: o.intervalCount })],
        currency_code: o.currency,
        collection_mode: "automatic",
        custom_data: { subscription_id: o.subscriptionId },
        checkout: { url: `${appOrigin()}/checkout/paddle` },
      },
    });
    return { providerRef: t.id, url: `/checkout/paddle?_ptxn=${encodeURIComponent(t.id)}` };
  },
  async requestCancelAtPeriodEnd(sub) {
    if (!sub.providerSubscriptionRef) throw new Error("This membership has no Paddle subscription yet.");
    await paddleFetch(`/subscriptions/${encodeURIComponent(sub.providerSubscriptionRef)}/cancel`, { method: "POST", body: { effective_from: "next_billing_period" } });
  },
  async requestRefund(order) {
    await paddleFetch("/adjustments", { method: "POST", body: { action: "refund", type: "full", transaction_id: order.providerRef, reason: "Refund requested by the library" } });
    // Paddle reviews refunds; access is removed only when the approved adjustment arrives.
    return { outcome: "requested" };
  },
  verifyWebhook: (req) => verifyPaddleWebhook(req),
};
