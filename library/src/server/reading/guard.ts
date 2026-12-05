import "server-only";
import { getCurrentUserId } from "@/server/auth/viewer";
import { loadReadingContext } from "@/server/content/access";
import { json, notFound } from "@/server/content/http";
import { sameOrigin } from "@/server/http/same-origin";
import { clientKey, rateLimit } from "@/server/rate-limit";

/** Signed-in viewer who can see this book. Personal data routes need an account. */
export async function personalGuard(req: Request, bookId: string, mutating: boolean): Promise<{ userId: string; bookId: string } | Response> {
  if (mutating && !sameOrigin(req)) return json({ error: "Cross-site request refused." }, { status: 403 });
  const userId = await getCurrentUserId(req);
  if (!userId) return json({ error: "Sign in to sync your reading across devices." }, { status: 401 });
  if (!(await rateLimit(`me:${clientKey(req, userId)}`, 120, 60))) return json({ error: "Too many requests." }, { status: 429 });
  const rc = await loadReadingContext(bookId, userId);
  if (!rc) return notFound();
  return { userId, bookId: rc.book.id };
}
