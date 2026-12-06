import { NextResponse, type NextRequest } from "next/server";

/**
 * Content Security Policy with a fresh nonce per request (Next.js applies it to its own
 * inline scripts). Scripts run only from this site, with the nonce, or from Paddle.js (for
 * the Paddle checkout page, which also shows Paddle's checkout frame). No other origin can
 * run script, and inline scripts without the nonce are refused. Styles allow
 * inline style attributes (used by the reader and the 3D room); scripts never run inline
 * without the nonce.
 */
export function buildCsp(nonce: string, dev: boolean, opts: { turnstile?: boolean } = {}): string {
  const paddle = "https://*.paddle.com";
  // Cloudflare Turnstile (only when configured) loads a script and shows its check in a frame.
  const turnstile = opts.turnstile ? " https://challenges.cloudflare.com" : "";
  return [
    "default-src 'self'",
    // blob: is needed by the EPUB reader (Readium injects its helpers into chapter frames as
    // blob: scripts and styles); creating one already requires running script here.
    `script-src 'self' 'nonce-${nonce}' blob: https://cdn.paddle.com${turnstile}${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline' blob:",
    `img-src 'self' blob: data: ${paddle}`,
    "font-src 'self' data:",
    `connect-src 'self' ${paddle}`,
    // The EPUB reader shows chapters in sandboxed blob: frames; Paddle's checkout is a frame.
    `frame-src 'self' blob: ${paddle}${turnstile}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const turnstile = Boolean(process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY);
  const csp = buildCsp(nonce, process.env.NODE_ENV === "development", { turnstile });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: API routes set their own headers, static files need none.
      source: "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|webp|ico|woff2?)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
