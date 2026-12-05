/**
 * Only same-site relative paths are allowed as "return to" targets after signing in, so
 * a crafted link can't bounce a reader to another website.
 */
export function safeNextPath(value: string | string[] | null | undefined, fallback = "/library"): string {
  const v = Array.isArray(value) ? value[0] : value;
  if (!v || typeof v !== "string") return fallback;
  if (!v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\") || /[\u0000-\u001f]/.test(v)) return fallback;
  try {
    const u = new URL(v, "http://local.invalid");
    if (u.origin !== "http://local.invalid") return fallback;
    if (u.pathname.startsWith("/api/")) return fallback;
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return fallback;
  }
}
