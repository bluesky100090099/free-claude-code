import "server-only";
import { headers } from "next/headers";
import { providerFor } from "./registry";

/** Host of the current request (pages and server actions). */
export async function requestHost(): Promise<string | null> {
  return (await headers()).get("host");
}

/** Whether checkout is open for this request, and whether it is the test sandbox. */
export async function checkoutMode(): Promise<"closed" | "test" | "live"> {
  const p = providerFor(await requestHost());
  return !p ? "closed" : p.isTest ? "test" : "live";
}

/** Only same-site relative paths may be used as “come back here” targets. */
export function safeReturnPath(v: unknown, fallback = "/"): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s.slice(0, 500) : fallback;
}
