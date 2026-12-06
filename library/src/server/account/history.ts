import "server-only";
import { desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { books, downloads } from "@/server/db/schema";

export { purchaseHistory } from "@/server/payments/checkout";

export async function downloadHistory(userId: string) {
  return db
    .select({ id: downloads.id, format: downloads.format, createdAt: downloads.createdAt, title: books.title, slug: books.slug })
    .from(downloads)
    .innerJoin(books, eq(books.id, downloads.bookId))
    .where(eq(downloads.userId, userId))
    .orderBy(desc(downloads.createdAt))
    .limit(100);
}
