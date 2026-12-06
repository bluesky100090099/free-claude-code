import type { PaymentEnvelope } from "./events";

export type CheckoutSession = { providerRef: string; url: string };
export type WebhookVerification =
  | { ok: true; envelope: PaymentEnvelope }
  /** Signed and genuine, but not an event that changes anything here (acknowledged with 200). */
  | { ok: true; ignore: string }
  | { ok: false; status: 400 | 401; reason: string };

export type ProviderCapabilities = {
  /** One-time book purchases. */
  oneTime: boolean;
  /** Recurring memberships. */
  subscriptions: boolean;
  /** Currencies the provider documents as supported, or null when it must be checked in its dashboard. */
  currencies: readonly string[] | null;
  /** Payment methods the provider's checkout may show (it decides per buyer, currency and device). */
  methods: string;
};

/**
 * What a payment provider must offer. Methods that “request” something change nothing in
 * our database: the provider confirms by sending a signed event, which `process.ts` applies.
 * The return page after checkout is never treated as proof of payment.
 */
export interface PaymentProvider {
  id: string;
  /** Shown to readers next to every checkout (test modes say so). */
  label: string;
  isTest: boolean;
  capabilities: ProviderCapabilities;
  createBookCheckout(o: { orderId: string; amountCents: number; currency: string; title: string }): Promise<CheckoutSession>;
  createMembershipCheckout(o: { subscriptionId: string; amountCents: number; currency: string; planName: string; interval: "month" | "year"; intervalCount: number }): Promise<CheckoutSession>;
  /** Where to send a reader who comes back to a checkout that is still open. */
  resumeUrl(ref: string): string | null;
  requestCancelAtPeriodEnd(sub: { id: string; providerRef: string; providerSubscriptionRef: string | null }): Promise<void>;
  requestRefund(order: { id: string; providerRef: string; totalCents: number; currency: string }): Promise<{ outcome: string; reason?: string }>;
  verifyWebhook(req: Request): Promise<WebhookVerification>;
}

/** Currencies with no minor unit (amounts are whole units). */
export const ZERO_DECIMAL = new Set(["JPY", "HUF", "TWD", "KRW", "VND", "CLP", "ISK", "UGX", "XAF", "XOF"]);

/** Minor units (cents) → the decimal string APIs like PayPal expect. */
export function toDecimal(minor: number, currency: string): string {
  if (ZERO_DECIMAL.has(currency)) return String(minor);
  return (minor / 100).toFixed(2);
}

/** A decimal string from a provider → minor units, or null if it isn't a clean amount. */
export function fromDecimal(value: string, currency: string): number | null {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  if (ZERO_DECIMAL.has(currency)) return value.includes(".") ? null : Number(value);
  const [whole, frac = ""] = value.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

export function supportsCurrency(p: { capabilities: ProviderCapabilities }, currency: string): boolean {
  return p.capabilities.currencies === null || p.capabilities.currencies.includes(currency);
}
