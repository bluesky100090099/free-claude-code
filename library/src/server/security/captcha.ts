type Env = Record<string, string | undefined>;

/** Auth endpoints that need a human check when Turnstile is configured. */
export const CAPTCHA_ENDPOINTS = ["/sign-up/email", "/sign-in/email", "/request-password-reset"];

export type TurnstileConfig = { siteKey: string; secretKey: string; verifyUrl?: string; hostnames: string[] };

/**
 * Cloudflare Turnstile (optional): set TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY to require
 * it on sign-up, email sign-in and password-reset requests. Tokens are checked server-side
 * with Cloudflare and must have been issued for this site's host name.
 * TURNSTILE_VERIFY_URL (a stand-in verification server for tests) is ignored in production.
 */
export function turnstileConfig(env: Env = process.env): TurnstileConfig | null {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim();
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim();
  if (!siteKey || !secretKey) return null;
  const hostnames = [env.APP_URL, env.BETTER_AUTH_URL].filter((u): u is string => Boolean(u)).map((u) => new URL(u).hostname);
  const verifyUrl = env.NODE_ENV !== "production" ? env.TURNSTILE_VERIFY_URL?.trim() || undefined : undefined;
  return { siteKey, secretKey, verifyUrl, hostnames: [...new Set(hostnames)] };
}

/** Only the public site key ever reaches the browser. */
export function turnstileSiteKey(env: Env = process.env): string | null {
  return turnstileConfig(env)?.siteKey ?? null;
}

export function captchaConfigProblems(env: Env): string[] {
  const site = Boolean(env.TURNSTILE_SITE_KEY?.trim());
  const secret = Boolean(env.TURNSTILE_SECRET_KEY?.trim());
  return site !== secret ? ["Set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY, or neither."] : [];
}
