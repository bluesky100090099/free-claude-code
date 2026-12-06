import { isLocalDeployment } from "@/lib/local-url";
import { paymentConfigProblems } from "@/server/payments/config";

type Env = Record<string, string | undefined>;

/**
 * Settings a public production deployment must have. Checked once when the server starts
 * (src/instrumentation.ts): if anything is missing the server refuses to start instead of
 * running with insecure defaults or failing later in front of readers.
 * Local production builds (APP_URL on localhost, e.g. the browser tests) are exempt.
 */
export function productionConfigProblems(env: Env = process.env): string[] {
  if (env.NODE_ENV !== "production") return [];
  const urls = [env.APP_URL, env.BETTER_AUTH_URL].filter((u): u is string => Boolean(u));
  // Exempt only when every configured URL is local; a mix is treated as a real deployment.
  if (urls.length > 0 && urls.every((u) => isLocalDeployment(u))) return [];
  const problems: string[] = [];
  if (urls.length === 0 || urls.some((u) => !/^https:\/\//.test(u))) problems.push("APP_URL and BETTER_AUTH_URL must be https:// URLs.");
  const secret = env.BETTER_AUTH_SECRET ?? "";
  if (secret.length < 32) problems.push("BETTER_AUTH_SECRET must be set to at least 32 random characters.");
  if ((env.EMAIL_DRIVER ?? "log").toLowerCase() !== "resend") problems.push('EMAIL_DRIVER must be "resend" (development email drivers are refused in production).');
  if (!env.RESEND_API_KEY) problems.push("RESEND_API_KEY must be set.");
  if (!env.EMAIL_FROM) problems.push("EMAIL_FROM must be set (an address on your verified Resend domain).");
  if (env.SEED_ADMIN_PASSWORD) problems.push("SEED_ADMIN_PASSWORD must not be set in production; provision administrators with `npm run admin -- grant`.");
  problems.push(...paymentConfigProblems(env));
  for (const k of Object.keys(env)) {
    if (k.startsWith("NEXT_PUBLIC_") && /SECRET|KEY|PASSWORD|TOKEN/i.test(k)) problems.push(`${k} looks like a secret but would be sent to browsers (NEXT_PUBLIC_ prefix).`);
  }
  return problems;
}

export function assertProductionConfig(env: Env = process.env): void {
  const problems = productionConfigProblems(env);
  if (problems.length > 0) {
    // Names of settings only; never print their values.
    throw new Error(`Refusing to start: production configuration is incomplete.\n - ${problems.join("\n - ")}`);
  }
}
