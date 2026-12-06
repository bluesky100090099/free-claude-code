import { getIPFromHeader } from "@better-auth/core/utils/ip";

type Env = Record<string, string | undefined>;

/**
 * Where the client's IP address comes from, shared by Better Auth and our own rate limits.
 *
 *   CLIENT_IP_HEADER  a single-value header your edge sets and clients can't forge,
 *                     e.g. "cf-connecting-ip" (Cloudflare) or "x-real-ip" (nginx). Default
 *                     "x-forwarded-for", which Vercel overwrites with the real address.
 *   TRUSTED_PROXIES   comma list of your own proxies' IPs/CIDRs. With it, a multi-hop
 *                     X-Forwarded-For is read from the right, skipping those proxies.
 *
 * Without TRUSTED_PROXIES a header holding several addresses is ignored, because its first
 * entry is whatever the client sent. Never configure a header the client can set directly.
 */
export function clientIpSettings(env: Env = process.env) {
  const header = (env.CLIENT_IP_HEADER ?? "x-forwarded-for").trim().toLowerCase() || "x-forwarded-for";
  const trustedProxies = (env.TRUSTED_PROXIES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return { header, trustedProxies };
}

/** The client's IP, or null when no trustworthy address is available. */
export function clientIp(headers: Headers, env: Env = process.env): string | null {
  const { header, trustedProxies } = clientIpSettings(env);
  const value = headers.get(header);
  if (!value) return null;
  return getIPFromHeader(value, { trustedProxies });
}
