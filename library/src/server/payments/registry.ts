import "server-only";
import { activeProvider } from "./config";
import type { PaymentProvider } from "./provider";
import { sandboxProvider } from "./sandbox";

const providers: Record<string, PaymentProvider> = { sandbox: sandboxProvider };

/** The provider that may be used for this request (null: checkout is closed). */
export function providerFor(host: string | null | undefined): PaymentProvider | null {
  const id = activeProvider(host);
  return id ? providers[id] : null;
}

/** A provider by id, only if it is the one enabled for this request. */
export function enabledProvider(id: string, host: string | null | undefined): PaymentProvider | null {
  const p = providerFor(host);
  return p && p.id === id ? p : null;
}
