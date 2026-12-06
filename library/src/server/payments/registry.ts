import "server-only";
import { activeProviders } from "./config";
import { paddleProvider } from "./paddle";
import { paypalProvider } from "./paypal";
import type { PaymentProvider } from "./provider";
import { sandboxProvider } from "./sandbox";

/** Every provider this build can talk to. Each is enabled separately in config.ts. */
const providers: Record<string, PaymentProvider> = { sandbox: sandboxProvider, paddle: paddleProvider, paypal: paypalProvider };

/** Providers enabled for this request, in the configured order. */
export function providersFor(host: string | null | undefined): PaymentProvider[] {
  return activeProviders(host).map((id) => providers[id]);
}

/** The provider to use (the reader's choice if it is enabled, else the first enabled one). */
export function providerFor(host: string | null | undefined, preferred?: string | null): PaymentProvider | null {
  const list = providersFor(host);
  return (preferred ? list.find((p) => p.id === preferred) : undefined) ?? list[0] ?? null;
}

/** A provider by id, only if it is enabled for this request. */
export function enabledProvider(id: string, host: string | null | undefined): PaymentProvider | null {
  return providersFor(host).find((p) => p.id === id) ?? null;
}
