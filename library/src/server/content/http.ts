import "server-only";
import { getCurrentUserId } from "@/server/auth/viewer";
import { clientKey, rateLimit } from "@/server/rate-limit";
import { loadReadingContext, type ReadingContext } from "./access";

/** Headers for every protected reading response: never cached by shared caches or the browser. */
export const PRIVATE_HEADERS: Record<string, string> = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  // If someone opens a chapter URL directly, it renders inert.
  "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'",
};

export const notFound = () => new Response("Not found", { status: 404, headers: PRIVATE_HEADERS });
export const forbidden = (message = "This part of the book isn’t included in your access.") =>
  new Response(message, { status: 403, headers: PRIVATE_HEADERS });
export const tooMany = () => new Response("Too many requests", { status: 429, headers: { ...PRIVATE_HEADERS, "Retry-After": "60" } });

export const READ_LIMIT = { requests: 300, windowSeconds: 60 };

/**
 * Resolve the viewer on the server, rate-limit, and load the book with this viewer's
 * access. Returns a Response to send as-is when the request can't continue.
 */
export async function readingGuard(req: Request, bookId: string): Promise<ReadingContext | Response> {
  const userId = await getCurrentUserId(req);
  if (!(await rateLimit(`read:${clientKey(req, userId)}`, READ_LIMIT.requests, READ_LIMIT.windowSeconds))) return tooMany();
  const ctx = await loadReadingContext(bookId, userId);
  return ctx ?? notFound();
}

export function json(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { ...PRIVATE_HEADERS, "Content-Type": "application/json; charset=utf-8", ...(init.headers as Record<string, string> | undefined) },
  });
}
