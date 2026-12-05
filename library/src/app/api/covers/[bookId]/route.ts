import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { books } from "@/server/db/schema";
import { storage } from "@/server/storage";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Covers of published books are public marketing assets, served from private storage. */
export async function GET(_req: Request, ctx: RouteContext<"/api/covers/[bookId]">) {
  const { bookId } = await ctx.params;
  if (!UUID.test(bookId)) return new Response("Not found", { status: 404 });
  const [book] = await db
    .select({ coverKey: books.coverKey, status: books.status })
    .from(books)
    .where(eq(books.id, bookId));
  // Draft covers are previewed in the admin through a separate authenticated route.
  if (!book?.coverKey || book.status !== "published") return new Response("Not found", { status: 404 });
  const [bytes, meta] = await Promise.all([storage().get(book.coverKey), storage().stat(book.coverKey)]);
  if (!bytes || !meta) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": meta.contentType,
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
