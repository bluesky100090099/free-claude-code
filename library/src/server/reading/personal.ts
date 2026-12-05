import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { bookmarks, readingProgress, type Locator } from "@/server/db/schema";

export async function getProgress(userId: string, bookId: string) {
  const [row] = await db.select().from(readingProgress).where(and(eq(readingProgress.userId, userId), eq(readingProgress.bookId, bookId)));
  return row ? { locator: row.locator, percent: row.percent, updatedAt: row.updatedAt.toISOString() } : null;
}

export async function saveProgress(userId: string, bookId: string, locator: Locator, percent: number) {
  const values = { userId, bookId, locator, percent: Math.round(percent), updatedAt: new Date() };
  await db
    .insert(readingProgress)
    .values(values)
    .onConflictDoUpdate({ target: [readingProgress.userId, readingProgress.bookId], set: { locator, percent: values.percent, updatedAt: values.updatedAt } });
}

export async function listBookmarks(userId: string, bookId: string) {
  const rows = await db
    .select()
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, userId), eq(bookmarks.bookId, bookId)))
    .orderBy(desc(bookmarks.createdAt));
  return rows.map((r) => ({ id: r.id, locator: r.locator, label: r.label, createdAt: r.createdAt.toISOString() }));
}

export const MAX_BOOKMARKS_PER_BOOK = 500;

export async function addBookmark(userId: string, bookId: string, locator: Locator, label: string) {
  const existing = await db.$count(bookmarks, and(eq(bookmarks.userId, userId), eq(bookmarks.bookId, bookId)));
  if (existing >= MAX_BOOKMARKS_PER_BOOK) return null;
  const [row] = await db.insert(bookmarks).values({ userId, bookId, locator, label }).returning();
  return { id: row.id, locator: row.locator, label: row.label, createdAt: row.createdAt.toISOString() };
}

export async function deleteBookmark(userId: string, bookId: string, id: string) {
  const rows = await db
    .delete(bookmarks)
    .where(and(eq(bookmarks.id, id), eq(bookmarks.userId, userId), eq(bookmarks.bookId, bookId)))
    .returning({ id: bookmarks.id });
  return rows.length > 0;
}
