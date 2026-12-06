import "server-only";
import { safeNextPath } from "@/lib/safe-redirect";
import { headers } from "next/headers";
import { supportsCurrency } from "./provider";
import { providerFor, providersFor } from "./registry";

/** Host of the current request (pages and server actions). */
export async function requestHost(): Promise<string | null> {
  return (await headers()).get("host");
}

/** Whether checkout is open for this request, and whether it is the test sandbox. */
export async function checkoutMode(): Promise<"closed" | "test" | "live"> {
  const p = providerFor(await requestHost());
  return !p ? "closed" : p.isTest ? "test" : "live";
}

/** Same rules as sign-in's `next` (one implementation): same-site paths only, no control characters. */
export function safeReturnPath(v: unknown, fallback = "/"): string {
  return typeof v === "string" && v.length <= 500 ? safeNextPath(v, fallback) : fallback;
}

export type PaymentChoice = { id: string; label: string; methods: string };

/** Payment options a reader can choose for a purchase or a membership in this currency. */
export async function paymentChoices(): Promise<{ book: (currency: string) => PaymentChoice[]; membership: (currency: string) => PaymentChoice[] }> {
  const list = providersFor(await requestHost());
  const pick = (need: "oneTime" | "subscriptions") => (currency: string) =>
    list.filter((p) => p.capabilities[need] && supportsCurrency(p, currency)).map((p) => ({ id: p.id, label: p.label, methods: p.capabilities.methods }));
  return { book: pick("oneTime"), membership: pick("subscriptions") };
}
