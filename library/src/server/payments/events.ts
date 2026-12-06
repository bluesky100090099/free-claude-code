import { z } from "zod";

const uuid = z.uuid();
const money = { amountCents: z.number().int().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) };
const iso = z.iso.datetime();

/**
 * Provider-neutral payment events. Each provider adapter turns its own webhooks into these;
 * `process.ts` applies them. `ref` is the provider's reference for the checkout or membership,
 * and must match what we stored when the checkout was created.
 */
export const paymentEventData = z.discriminatedUnion("type", [
  z.object({ type: z.literal("checkout.paid"), orderId: uuid, ref: z.string(), ...money }),
  z.object({ type: z.literal("checkout.failed"), orderId: uuid, ref: z.string() }),
  z.object({ type: z.literal("checkout.canceled"), orderId: uuid, ref: z.string() }),
  z.object({ type: z.literal("order.refunded"), orderId: uuid, ref: z.string(), ...money }),
  z.object({ type: z.literal("membership.activated"), subscriptionId: uuid, ref: z.string(), ...money, periodStart: iso, periodEnd: iso, providerSubscriptionRef: z.string().min(1).max(200).optional() }),
  z.object({ type: z.literal("membership.checkout_closed"), subscriptionId: uuid, ref: z.string(), reason: z.enum(["failed", "canceled"]) }),
  z.object({ type: z.literal("membership.renewed"), subscriptionId: uuid, ref: z.string(), ...money, periodEnd: iso }),
  z.object({ type: z.literal("membership.payment_failed"), subscriptionId: uuid, ref: z.string() }),
  z.object({ type: z.literal("membership.cancel_scheduled"), subscriptionId: uuid, ref: z.string() }),
  z.object({ type: z.literal("membership.ended"), subscriptionId: uuid, ref: z.string(), endedAt: iso }),
]);
export type PaymentEventData = z.infer<typeof paymentEventData>;
export type PaymentEventType = PaymentEventData["type"];

export const paymentEnvelope = z.object({
  id: z.string().min(8).max(200),
  created: z.number().int(),
  data: paymentEventData,
});
export type PaymentEnvelope = z.infer<typeof paymentEnvelope>;
