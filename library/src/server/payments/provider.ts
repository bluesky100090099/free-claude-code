import type { PaymentEnvelope } from "./events";

export type CheckoutSession = { providerRef: string; url: string };
export type WebhookVerification = { ok: true; envelope: PaymentEnvelope } | { ok: false; status: 400; reason: string };

/**
 * What a payment provider must offer. Methods that “request” something change nothing in
 * our database: the provider confirms by sending an event, which `process.ts` applies.
 * Stage 8 adds a real provider by implementing this interface and registering it.
 */
export interface PaymentProvider {
  id: string;
  /** Shown to readers next to every checkout (the sandbox says it is a test). */
  label: string;
  isTest: boolean;
  createBookCheckout(o: { orderId: string; amountCents: number; currency: string; title: string }): Promise<CheckoutSession>;
  createMembershipCheckout(o: { subscriptionId: string; amountCents: number; currency: string; planName: string }): Promise<CheckoutSession>;
  requestCancelAtPeriodEnd(sub: { id: string; providerRef: string }): Promise<void>;
  requestRefund(order: { id: string; providerRef: string; totalCents: number; currency: string }): Promise<{ outcome: string; reason?: string }>;
  verifyWebhook(req: Request): Promise<WebhookVerification>;
}
