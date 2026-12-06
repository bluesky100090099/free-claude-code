import "server-only";
import { randomUUID } from "node:crypto";
import { paymentEnvelope, type PaymentEventData } from "./events";
import type { PaymentProvider } from "./provider";
import { SIGNATURE_HEADER, signPayload, verifySignature } from "./signing";

/**
 * Local test payments. No card data, no money, no network: “paying” means pressing a
 * button on a page labelled as a test, which makes this adapter sign an event and deliver it
 * to the webhook handler like a real provider would. Enabled only by `sandboxStatus()`.
 */
function secret(): string {
  const s = process.env.SANDBOX_WEBHOOK_SECRET ?? "";
  if (s.length < 32) throw new Error("SANDBOX_WEBHOOK_SECRET is not configured.");
  return s;
}

/** Build and sign an event: the exact bytes and header a webhook request carries. */
export function signedSandboxEvent(data: PaymentEventData, now = new Date()) {
  const body = JSON.stringify(paymentEnvelope.parse({ id: `evt_sbx_${randomUUID()}`, created: Math.floor(now.getTime() / 1000), data }));
  return { body, signature: signPayload(secret(), body, Math.floor(now.getTime() / 1000)) };
}

/**
 * Deliver a signed event through the same handler the HTTP webhook route uses, so there is no
 * unsigned shortcut. Imported lazily to avoid a cycle (webhook → registry → sandbox).
 */
export async function emitSandboxEvent(data: PaymentEventData) {
  const { body, signature } = signedSandboxEvent(data);
  const { receiveWebhook } = await import("./webhook");
  const res = await receiveWebhook("sandbox", new Request("http://localhost/api/payments/webhook/sandbox", {
    method: "POST",
    headers: { "content-type": "application/json", [SIGNATURE_HEADER]: signature, host: "localhost" },
    body,
  }));
  if (!res.ok) throw new Error(`Sandbox event was not accepted (${res.status}).`);
  return (await res.json()) as { outcome: string; reason?: string };
}

export const sandboxProvider: PaymentProvider = {
  id: "sandbox",
  label: "Test payment (sandbox): no real money",
  isTest: true,
  capabilities: { oneTime: true, subscriptions: true, currencies: null, methods: "Test buttons only (no card, no money)" },
  resumeUrl: (ref) => `/checkout/sandbox/${ref}`,
  async createBookCheckout() {
    const providerRef = `cs_sbx_${randomUUID()}`;
    return { providerRef, url: `/checkout/sandbox/${providerRef}` };
  },
  async createMembershipCheckout() {
    const providerRef = `sub_sbx_${randomUUID()}`;
    return { providerRef, url: `/checkout/sandbox/${providerRef}` };
  },
  async requestCancelAtPeriodEnd(sub) {
    await emitSandboxEvent({ type: "membership.cancel_scheduled", subscriptionId: sub.id, ref: sub.providerRef });
  },
  async requestRefund(order) {
    return emitSandboxEvent({ type: "order.refunded", orderId: order.id, ref: order.providerRef, amountCents: order.totalCents, currency: order.currency });
  },
  async verifyWebhook(req) {
    const body = await req.text();
    const check = verifySignature(secret(), req.headers.get(SIGNATURE_HEADER), body);
    if (!check.ok) return { ok: false, status: 400, reason: `signature_${check.reason}` };
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      return { ok: false, status: 400, reason: "invalid_json" };
    }
    const parsed = paymentEnvelope.safeParse(json);
    if (!parsed.success) return { ok: false, status: 400, reason: "invalid_event" };
    return { ok: true, envelope: parsed.data };
  },
};
