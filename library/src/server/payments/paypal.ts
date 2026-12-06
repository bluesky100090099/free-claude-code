import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { orders } from "@/server/db/schema";
import { liveApproved } from "./config";
import { paymentEnvelope, type PaymentEventData } from "./events";
import { fromDecimal, toDecimal, type PaymentProvider, type WebhookVerification } from "./provider";

/**
 * PayPal Checkout (Orders v2), one-time book purchases only.
 *
 * Built against developer.paypal.com:
 *  - POST /v2/checkout/orders (intent CAPTURE, custom_id = our order id) → approve link;
 *  - after approval the reader returns to /api/payments/paypal/return, which asks PayPal to
 *    capture. That return is NOT proof of payment: access is granted only by the
 *    PAYMENT.CAPTURE.COMPLETED webhook, verified with POST /v1/notifications/verify-webhook-signature;
 *  - refunds: POST /v2/payments/captures/{id}/refund; access ends on PAYMENT.CAPTURE.REFUNDED.
 *
 * Recurring memberships through PayPal directly are NOT offered: PayPal Subscriptions need
 * catalog plans created in PayPal, and we could not confirm that recurring billing is
 * available to a merchant account registered in Morocco. Paddle's checkout can take PayPal
 * for memberships instead. PayPal's REST currency list does not include MAD.
 */
export const PAYPAL_CURRENCIES = ["AUD", "BRL", "CAD", "CNY", "CZK", "DKK", "EUR", "HKD", "HUF", "ILS", "JPY", "MYR", "MXN", "TWD", "NZD", "NOK", "PHP", "PLN", "GBP", "SGD", "SEK", "CHF", "THB", "USD"] as const;

const apiBase = () => (liveApproved() ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com");
const appOrigin = () => new URL(process.env.APP_URL ?? "http://localhost:3000").origin;

let token: { value: string; expires: number; base: string } | null = null;

async function accessToken(): Promise<string> {
  const base = apiBase();
  if (token && token.base === base && token.expires > Date.now() + 60_000) return token.value;
  const id = process.env.PAYPAL_CLIENT_ID ?? "";
  const secret = process.env.PAYPAL_CLIENT_SECRET ?? "";
  if (!id || !secret) throw new Error("PayPal is not configured.");
  const res = await fetch(`${base}/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!res.ok || !json?.access_token) {
    console.error(`[paypal] token request failed: ${res.status}`);
    throw new Error("The payment provider refused the request.");
  }
  token = { value: json.access_token, expires: Date.now() + (json.expires_in ?? 300) * 1000, base };
  return token.value;
}

export function resetPayPalTokenCache() {
  token = null;
}

async function paypalFetch<T>(path: string, init: { method: "GET" | "POST"; body?: unknown; idempotencyKey?: string }): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      "Content-Type": "application/json",
      ...(init.idempotencyKey ? { "PayPal-Request-Id": init.idempotencyKey } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as (T & { name?: string }) | null;
  if (!res.ok || !json) {
    console.error(`[paypal] ${init.method} ${path.split("/").slice(0, 4).join("/")} failed: ${res.status} ${json?.name ?? ""}`);
    throw new Error("The payment provider refused the request.");
  }
  return json;
}

type PayPalLink = { rel: string; href: string };
type PayPalAmount = { currency_code: string; value: string };

/** Map a verified PayPal notification to our event. */
export async function mapPayPalEvent(ev: { event_type: string; resource: Record<string, unknown> }): Promise<{ data: PaymentEventData } | { ignore: string }> {
  const r = ev.resource;
  const orderId = typeof r.custom_id === "string" ? r.custom_id : null;
  if (!orderId || !/^[0-9a-f-]{36}$/.test(orderId)) return { ignore: "not_ours" };
  const [order] = await db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.provider, "paypal")));
  if (!order?.providerRef) return { ignore: "unknown_order" };
  const related = (r.supplementary_data as { related_ids?: { order_id?: string } } | undefined)?.related_ids?.order_id;
  const amount = r.amount as PayPalAmount | undefined;
  const money = amount ? { amountCents: fromDecimal(amount.value, amount.currency_code), currency: amount.currency_code } : null;

  switch (ev.event_type) {
    case "PAYMENT.CAPTURE.COMPLETED":
      if (!money || money.amountCents === null) return { ignore: "no_amount" };
      // The event must belong to the PayPal order we created for this order.
      return { data: { type: "checkout.paid", orderId, ref: related ?? "", amountCents: money.amountCents, currency: money.currency } };
    case "PAYMENT.CAPTURE.DENIED":
    case "PAYMENT.CAPTURE.DECLINED":
      return { data: { type: "checkout.failed", orderId, ref: related ?? "" } };
    case "PAYMENT.CAPTURE.REFUNDED":
    case "PAYMENT.CAPTURE.REVERSED":
      // A refund resource carries the refunded amount; only a full refund removes access.
      if (!money || money.amountCents === null) return { ignore: "no_amount" };
      return { data: { type: "order.refunded", orderId, ref: order.providerRef, amountCents: money.amountCents, currency: money.currency } };
    default:
      return { ignore: `unhandled_${ev.event_type}` };
  }
}

/** Ask PayPal whether the notification is genuine (it checks the certificate chain and signature). */
async function verifyWithPayPal(req: Request, event: unknown): Promise<boolean> {
  const h = (n: string) => req.headers.get(n) ?? "";
  if (!h("paypal-transmission-id") || !h("paypal-transmission-sig")) return false;
  const res = await paypalFetch<{ verification_status?: string }>("/v1/notifications/verify-webhook-signature", {
    method: "POST",
    body: {
      auth_algo: h("paypal-auth-algo"),
      cert_url: h("paypal-cert-url"),
      transmission_id: h("paypal-transmission-id"),
      transmission_sig: h("paypal-transmission-sig"),
      transmission_time: h("paypal-transmission-time"),
      webhook_id: process.env.PAYPAL_WEBHOOK_ID ?? "",
      webhook_event: event,
    },
  });
  return res.verification_status === "SUCCESS";
}

export async function verifyPayPalWebhook(req: Request, verify: (req: Request, event: unknown) => Promise<boolean> = verifyWithPayPal): Promise<WebhookVerification> {
  const body = await req.text();
  let json: { id?: string; event_type?: string; create_time?: string; resource?: Record<string, unknown> };
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, status: 400, reason: "invalid_json" };
  }
  if (!json.id || !json.event_type || !json.resource) return { ok: false, status: 400, reason: "invalid_event" };
  let genuine = false;
  try {
    genuine = await verify(req, json);
  } catch {
    genuine = false;
  }
  if (!genuine) return { ok: false, status: 400, reason: "signature_mismatch" };
  const mapped = await mapPayPalEvent({ event_type: json.event_type, resource: json.resource });
  if ("ignore" in mapped) return { ok: true, ignore: mapped.ignore };
  const parsed = paymentEnvelope.safeParse({ id: json.id, created: Math.floor(new Date(json.create_time ?? Date.now()).getTime() / 1000), data: mapped.data });
  if (!parsed.success) return { ok: false, status: 400, reason: "invalid_event" };
  return { ok: true, envelope: parsed.data };
}

/** Called when the reader comes back from approving: asks PayPal to take the payment. */
export async function capturePayPalOrder(paypalOrderId: string, orderId: string): Promise<void> {
  await paypalFetch(`/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, { method: "POST", body: {}, idempotencyKey: `capture-${orderId}` });
}

export const paypalProvider: PaymentProvider = {
  id: "paypal",
  get label() {
    return liveApproved() ? "PayPal" : "PayPal sandbox: test payment, no real money";
  },
  get isTest() {
    return !liveApproved();
  },
  capabilities: { oneTime: true, subscriptions: false, currencies: PAYPAL_CURRENCIES, methods: "PayPal balance and cards through PayPal, where PayPal offers them" },
  resumeUrl: () => null,
  async createBookCheckout(o) {
    const created = await paypalFetch<{ id: string; links?: PayPalLink[] }>("/v2/checkout/orders", {
      method: "POST",
      idempotencyKey: `order-${o.orderId}`,
      body: {
        intent: "CAPTURE",
        purchase_units: [{ reference_id: o.orderId, custom_id: o.orderId, description: o.title.slice(0, 120), amount: { currency_code: o.currency, value: toDecimal(o.amountCents, o.currency) } }],
        payment_source: {
          paypal: {
            experience_context: {
              shipping_preference: "NO_SHIPPING",
              user_action: "PAY_NOW",
              return_url: `${appOrigin()}/api/payments/paypal/return?order=${o.orderId}`,
              cancel_url: `${appOrigin()}/checkout/return?order=${o.orderId}&canceled=1`,
            },
          },
        },
      },
    });
    const approve = created.links?.find((l) => l.rel === "payer-action" || l.rel === "approve")?.href;
    if (!approve || !approve.startsWith("https://")) throw new Error("PayPal did not return a checkout link.");
    return { providerRef: created.id, url: approve };
  },
  async createMembershipCheckout() {
    throw new Error("Memberships can't be paid with PayPal directly.");
  },
  async requestCancelAtPeriodEnd() {
    throw new Error("PayPal memberships are not supported.");
  },
  async requestRefund(order) {
    const o = await paypalFetch<{ purchase_units?: { payments?: { captures?: { id: string; status: string }[] } }[] }>(`/v2/checkout/orders/${encodeURIComponent(order.providerRef)}`, { method: "GET" });
    const capture = o.purchase_units?.[0]?.payments?.captures?.find((c) => c.status === "COMPLETED");
    if (!capture) return { outcome: "rejected", reason: "no_completed_capture" };
    await paypalFetch(`/v2/payments/captures/${encodeURIComponent(capture.id)}/refund`, { method: "POST", body: {}, idempotencyKey: `refund-${order.id}` });
    return { outcome: "requested" };
  },
  verifyWebhook: (req) => verifyPayPalWebhook(req),
};
