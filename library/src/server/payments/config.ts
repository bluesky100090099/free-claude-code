import { isLocalDeployment } from "@/lib/local-url";

type Env = Record<string, string | undefined>;

/** Payment providers this build knows. Stage 8 adds a real one here. */
export const KNOWN_PROVIDERS = ["none", "sandbox"] as const;
export type ProviderId = Exclude<(typeof KNOWN_PROVIDERS)[number], "none">;

export function configuredProvider(env: Env = process.env): string {
  return (env.PAYMENTS_PROVIDER ?? "none").trim().toLowerCase() || "none";
}

/** True for a Host header (or host name) that points at this machine. */
export function isLocalHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(name.toLowerCase());
}

export type SandboxStatus = { enabled: true } | { enabled: false; reason: string };

/**
 * The test sandbox is enabled only on this machine. Every condition is checked on every
 * request that touches it (see docs/ARCHITECTURE.md §11, “How the sandbox is kept local-only”).
 * `host` is the Host of the current request; pass it whenever there is one.
 */
export function sandboxStatus(host: string | null | undefined, env: Env = process.env): SandboxStatus {
  if (configuredProvider(env) !== "sandbox") return { enabled: false, reason: "PAYMENTS_PROVIDER is not sandbox" };
  if ((env.SANDBOX_WEBHOOK_SECRET ?? "").length < 32) return { enabled: false, reason: "SANDBOX_WEBHOOK_SECRET is missing or shorter than 32 characters" };
  const urls = [env.APP_URL, env.BETTER_AUTH_URL];
  if (!urls.every((u) => Boolean(u) && isLocalDeployment(u))) return { enabled: false, reason: "APP_URL and BETTER_AUTH_URL must both be local" };
  if (env.VERCEL) return { enabled: false, reason: "running on Vercel" };
  if (!isLocalHost(host)) return { enabled: false, reason: "the request did not arrive on a local host name" };
  return { enabled: true };
}

/** The provider that may take checkouts for this request, or null (checkout closed). */
export function activeProvider(host: string | null | undefined, env: Env = process.env): ProviderId | null {
  return sandboxStatus(host, env).enabled ? "sandbox" : null;
}

/** Startup-check problems for a public deployment (used by server/config/production.ts). */
export function paymentConfigProblems(env: Env = process.env): string[] {
  const p = configuredProvider(env);
  if (p === "none") return [];
  if (p === "sandbox") return ["PAYMENTS_PROVIDER=sandbox is for local development only and is refused on a public deployment."];
  return [`PAYMENTS_PROVIDER=${p} is not a supported payment provider.`];
}
