import "server-only";

/**
 * Reject cross-site state-changing requests. Browsers always send Origin on POST/PUT/
 * DELETE fetches; a mismatch with the Host means another site is making the request.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}
