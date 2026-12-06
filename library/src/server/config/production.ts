import { isLocalDeployment } from "@/lib/local-url";
import { paymentConfigProblems } from "@/server/payments/config";
import { captchaConfigProblems } from "@/server/security/captcha";
import { s3SettingsFromEnv } from "@/server/storage/s3";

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
  problems.push(...storageConfigProblems(env));
  problems.push(...captchaConfigProblems(env));
  if (env.ERROR_ALERT_WEBHOOK_URL && !env.ERROR_ALERT_WEBHOOK_URL.startsWith("https://")) problems.push("ERROR_ALERT_WEBHOOK_URL must be an https:// URL.");
  for (const k of Object.keys(env)) {
    if (k.startsWith("NEXT_PUBLIC_") && /SECRET|KEY|PASSWORD|TOKEN/i.test(k)) problems.push(`${k} looks like a secret but would be sent to browsers (NEXT_PUBLIC_ prefix).`);
  }
  return problems;
}

/** Private files must survive restarts and redeploys, and be backed up. */
export function storageConfigProblems(env: Env): string[] {
  const kind = (env.STORAGE_DRIVER ?? "").trim().toLowerCase() || "local";
  if (kind === "s3") {
    const problems: string[] = [];
    if (!env.S3_BUCKET?.trim()) problems.push("S3_BUCKET must be set for STORAGE_DRIVER=s3.");
    if (Boolean(env.S3_ACCESS_KEY_ID?.trim()) !== Boolean(env.S3_SECRET_ACCESS_KEY?.trim())) problems.push("Set both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or neither (to use the platform's role).");
    if (env.S3_ENDPOINT && !/^https:\/\//.test(env.S3_ENDPOINT)) problems.push("S3_ENDPOINT must be an https:// URL in production.");
    if (problems.length === 0) {
      try {
        s3SettingsFromEnv(env);
      } catch (e) {
        problems.push(`${(e as Error).message}.`);
      }
    }
    return problems;
  }
  if (kind === "local") {
    if (env.VERCEL) return ["STORAGE_DRIVER=local can't be used on Vercel (its disk is temporary); use STORAGE_DRIVER=s3."];
    if ((env.STORAGE_LOCAL_PERSISTENT ?? "").trim().toLowerCase() !== "true") {
      return ["STORAGE_DRIVER=local in production needs a persistent, backed-up disk: set STORAGE_LOCAL_PERSISTENT=true to confirm, or use STORAGE_DRIVER=s3."];
    }
    return [];
  }
  return [`STORAGE_DRIVER must be "local" or "s3", not "${kind}".`];
}

export function assertProductionConfig(env: Env = process.env): void {
  const problems = productionConfigProblems(env);
  if (problems.length > 0) {
    // Names of settings only; never print their values.
    throw new Error(`Refusing to start: production configuration is incomplete.\n - ${problems.join("\n - ")}`);
  }
}
