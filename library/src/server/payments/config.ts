import { isLocalDeployment } from "@/lib/local-url";

type Env = Record<string, string | undefined>;

/**
 * Payment configuration. Everything here is read from environment variables on every
 * request, and each provider is enabled on its own:
 *
 *   PAYMENTS_PROVIDERS = comma list of: sandbox, paddle, paypal   (old name: PAYMENTS_PROVIDER)
 *   PAYMENTS_MODE      = test (default) | live
 *   PAYMENTS_LIVE_APPROVED = true      required as well for live mode; set only by the owner
 *
 * In test mode Paddle and PayPal talk to their sandbox APIs and no real money moves. Live
 * mode needs both PAYMENTS_MODE=live and PAYMENTS_LIVE_APPROVED=true; without the second,
 * real providers stay closed (never silently fall back to live).
 */
export const KNOWN_PROVIDERS = ["sandbox", "paddle", "paypal"] as const;
export type ProviderId = (typeof KNOWN_PROVIDERS)[number];

export function configuredProviders(env: Env = process.env): string[] {
  const raw = env.PAYMENTS_PROVIDERS ?? env.PAYMENTS_PROVIDER ?? "none";
  const list = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s && s !== "none");
  return [...new Set(list)];
}

/** Back-compat: the first configured provider, or "none". */
export function configuredProvider(env: Env = process.env): string {
  return configuredProviders(env)[0] ?? "none";
}

export type PaymentsMode = "test" | "live";
export function paymentsMode(env: Env = process.env): PaymentsMode {
  return (env.PAYMENTS_MODE ?? "test").trim().toLowerCase() === "live" ? "live" : "test";
}
export function liveApproved(env: Env = process.env): boolean {
  return paymentsMode(env) === "live" && (env.PAYMENTS_LIVE_APPROVED ?? "").trim().toLowerCase() === "true";
}

/** True for a Host header (or host name) that points at this machine. */
export function isLocalHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(name.toLowerCase());
}

export type ProviderStatus = { enabled: true } | { enabled: false; reason: string };
export type SandboxStatus = ProviderStatus;

/**
 * The test sandbox is enabled only on this machine. Every condition is checked on every
 * request that touches it (see docs/ARCHITECTURE.md §11, “How the sandbox is kept local-only”).
 * `host` is the Host of the current request; pass it whenever there is one.
 */
export function sandboxStatus(host: string | null | undefined, env: Env = process.env): SandboxStatus {
  if (!configuredProviders(env).includes("sandbox")) return { enabled: false, reason: "sandbox is not in PAYMENTS_PROVIDERS" };
  if ((env.SANDBOX_WEBHOOK_SECRET ?? "").length < 32) return { enabled: false, reason: "SANDBOX_WEBHOOK_SECRET is missing or shorter than 32 characters" };
  const urls = [env.APP_URL, env.BETTER_AUTH_URL];
  if (!urls.every((u) => Boolean(u) && isLocalDeployment(u))) return { enabled: false, reason: "APP_URL and BETTER_AUTH_URL must both be local" };
  if (env.VERCEL) return { enabled: false, reason: "running on Vercel" };
  if (paymentsMode(env) === "live") return { enabled: false, reason: "the sandbox never runs in live mode" };
  if (!isLocalHost(host)) return { enabled: false, reason: "the request did not arrive on a local host name" };
  return { enabled: true };
}

/** Variables each real provider needs (names only; values are never logged). */
export const PROVIDER_ENV: Record<"paddle" | "paypal", string[]> = {
  paddle: ["PADDLE_API_KEY", "PADDLE_WEBHOOK_SECRET", "PADDLE_CLIENT_TOKEN"],
  paypal: ["PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET", "PAYPAL_WEBHOOK_ID"],
};

export function realProviderStatus(id: "paddle" | "paypal", env: Env = process.env): ProviderStatus {
  if (!configuredProviders(env).includes(id)) return { enabled: false, reason: `${id} is not in PAYMENTS_PROVIDERS` };
  const missing = PROVIDER_ENV[id].filter((k) => !(env[k] ?? "").trim());
  if (missing.length) return { enabled: false, reason: `missing ${missing.join(", ")}` };
  if (paymentsMode(env) === "live" && !liveApproved(env)) return { enabled: false, reason: "PAYMENTS_MODE=live without PAYMENTS_LIVE_APPROVED=true" };
  return { enabled: true };
}

export function providerStatus(id: string, host: string | null | undefined, env: Env = process.env): ProviderStatus {
  if (id === "sandbox") return sandboxStatus(host, env);
  if (id === "paddle" || id === "paypal") return realProviderStatus(id, env);
  return { enabled: false, reason: `${id} is not a supported payment provider` };
}

/** Providers that may take checkouts for this request, in configured order. */
export function activeProviders(host: string | null | undefined, env: Env = process.env): ProviderId[] {
  return configuredProviders(env).filter((id): id is ProviderId => providerStatus(id, host, env).enabled);
}

/** Back-compat: the first active provider. */
export function activeProvider(host: string | null | undefined, env: Env = process.env): ProviderId | null {
  return activeProviders(host, env)[0] ?? null;
}

/** Startup-check problems for a public deployment (used by server/config/production.ts). */
export function paymentConfigProblems(env: Env = process.env): string[] {
  const problems: string[] = [];
  for (const p of configuredProviders(env)) {
    if (p === "sandbox") problems.push("PAYMENTS_PROVIDERS includes sandbox: the sandbox is for local development only and is refused on a public deployment.");
    else if (p === "paddle" || p === "paypal") {
      const missing = PROVIDER_ENV[p].filter((k) => !(env[k] ?? "").trim());
      if (missing.length) problems.push(`${p} is enabled but ${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} not set.`);
    } else problems.push(`${p} is not a supported payment provider.`);
  }
  const rawMode = (env.PAYMENTS_MODE ?? "test").trim().toLowerCase();
  if (rawMode !== "test" && rawMode !== "live") problems.push(`PAYMENTS_MODE must be "test" or "live", not "${rawMode}".`);
  if (paymentsMode(env) === "live" && !liveApproved(env)) problems.push("PAYMENTS_MODE=live requires PAYMENTS_LIVE_APPROVED=true (the owner's explicit approval).");
  if (liveApproved(env) && configuredProviders(env).includes("sandbox")) problems.push("The sandbox cannot be enabled together with live payments.");
  return problems;
}
