import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { isSubscriptionLive } from "@/domain/entitlements";
import { booksByIds, type BookCard } from "@/server/catalog/books";
import { db } from "@/server/db/client";
import { books, entitlements, readingProgress, savedBooks, subscriptionPlans, subscriptions } from "@/server/db/schema";

const NO_PLAN_DETAILS = { scope: "all_eligible", allowsDownloads: false, bookIds: [] } as const;

export type Membership = {
  planName: string;
  status: string;
  live: boolean;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
};

export type PersonalLibrary = {
  inProgress: { book: BookCard; percent: number; updatedAt: string }[];
  owned: BookCard[];
  saved: BookCard[];
  memberships: Membership[];
};

/**
 * Everything on the reader's "My library" page. It lists what the reader has; whether a
 * book can actually be opened in full is still decided per request by the access rules.
 */
export async function personalLibrary(userId: string, now = new Date()): Promise<PersonalLibrary> {
  const [ownedRows, progressRows, savedRows, subRows] = await Promise.all([
    db
      .select({ bookId: entitlements.bookId })
      .from(entitlements)
      .where(and(eq(entitlements.userId, userId), isNull(entitlements.revokedAt)))
      .orderBy(desc(entitlements.createdAt)),
    db
      .select({ bookId: readingProgress.bookId, percent: readingProgress.percent, updatedAt: readingProgress.updatedAt })
      .from(readingProgress)
      .where(eq(readingProgress.userId, userId))
      .orderBy(desc(readingProgress.updatedAt))
      .limit(12),
    db.select({ bookId: savedBooks.bookId }).from(savedBooks).where(eq(savedBooks.userId, userId)).orderBy(desc(savedBooks.createdAt)),
    db
      .select({ sub: subscriptions, planName: subscriptionPlans.name })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
      .where(eq(subscriptions.userId, userId))
      .orderBy(desc(subscriptions.createdAt)),
  ]);

  const [owned, progressCards, saved] = await Promise.all([
    booksByIds(ownedRows.map((r) => r.bookId)),
    booksByIds(progressRows.map((r) => r.bookId)),
    booksByIds(savedRows.map((r) => r.bookId)),
  ]);
  const cardById = new Map(progressCards.map((c) => [c.id, c]));

  return {
    inProgress: progressRows
      .filter((r) => cardById.has(r.bookId) && r.percent < 100)
      .map((r) => ({ book: cardById.get(r.bookId)!, percent: r.percent, updatedAt: r.updatedAt.toISOString() })),
    owned,
    saved,
    memberships: subRows
      .filter(({ sub }) => sub.status !== "incomplete")
      .map(({ sub, planName }) => ({
        planName,
        status: sub.status,
        live: isSubscriptionLive({ status: sub.status, currentPeriodEnd: sub.currentPeriodEnd, plan: NO_PLAN_DETAILS }, now),
        currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
        cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      })),
  };
}

export async function isSaved(userId: string, bookId: string): Promise<boolean> {
  const [row] = await db.select({ one: savedBooks.bookId }).from(savedBooks).where(and(eq(savedBooks.userId, userId), eq(savedBooks.bookId, bookId)));
  return Boolean(row);
}

/** Save or unsave a published book. Returns the new state, or null if the book isn't available. */
export async function setSaved(userId: string, bookId: string, save: boolean): Promise<boolean | null> {
  const [book] = await db.select({ id: books.id }).from(books).where(and(eq(books.id, bookId), eq(books.status, "published")));
  if (!book) return null;
  if (save) await db.insert(savedBooks).values({ userId, bookId }).onConflictDoNothing();
  else await db.delete(savedBooks).where(and(eq(savedBooks.userId, userId), eq(savedBooks.bookId, bookId)));
  return save;
}
