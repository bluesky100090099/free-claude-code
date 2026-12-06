import "server-only";
import { and, desc, eq, inArray, isNull, notInArray } from "drizzle-orm";
import { isSubscriptionLive } from "@/domain/entitlements";
import { booksByIds, type BookCard } from "@/server/catalog/books";
import { db } from "@/server/db/client";
import { bookFiles, books, entitlements, readingProgress, savedBooks, subscriptionPlanBooks, subscriptionPlans, subscriptions } from "@/server/db/schema";

const NO_PLAN_DETAILS = { scope: "all_eligible", allowsDownloads: false, bookIds: [] } as const;

export type Membership = {
  id: string;
  provider: string;
  planName: string;
  status: string;
  live: boolean;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
};

export type PersonalLibrary = {
  inProgress: { book: BookCard; percent: number; updatedAt: string }[];
  /** Bought or given: permanent. `source` tells them apart. */
  owned: (BookCard & { source: "purchase" | "grant" })[];
  /** Readable only through the live membership (not owned). */
  membershipBooks: BookCard[];
  /** Owned books this reader may download, with the formats on offer. */
  downloads: { book: BookCard; formats: ("epub" | "pdf")[] }[];
  saved: BookCard[];
  memberships: Membership[];
};

const MEMBERSHIP_SHELF_LIMIT = 24;

/**
 * Everything on the reader's "My library" page. It lists what the reader has; whether a
 * book can actually be opened in full is still decided per request by the access rules.
 */
export async function personalLibrary(userId: string, now = new Date()): Promise<PersonalLibrary> {
  const [ownedRows, progressRows, savedRows, subRows] = await Promise.all([
    db
      .select({ bookId: entitlements.bookId, source: entitlements.source })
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

  const [ownedCards, progressCards, saved] = await Promise.all([
    booksByIds(ownedRows.map((r) => r.bookId), { includeArchived: true }),
    booksByIds(progressRows.map((r) => r.bookId)),
    booksByIds(savedRows.map((r) => r.bookId)),
  ]);
  const cardById = new Map(progressCards.map((c) => [c.id, c]));
  // A book bought and also granted counts as bought.
  const sourceOf = new Map<string, "purchase" | "grant">();
  for (const r of ownedRows) if (sourceOf.get(r.bookId) !== "purchase") sourceOf.set(r.bookId, r.source);
  const owned = ownedCards.map((c) => ({ ...c, source: sourceOf.get(c.id) ?? "grant" }));
  const ownedIds = owned.map((b) => b.id);

  const live = subRows.find(({ sub }) => isSubscriptionLive({ status: sub.status, currentPeriodEnd: sub.currentPeriodEnd, plan: NO_PLAN_DETAILS }, now));
  let membershipBooks: BookCard[] = [];
  if (live) {
    const conditions = [eq(books.status, "published"), eq(books.subscriptionEligible, true)];
    if (ownedIds.length) conditions.push(notInArray(books.id, ownedIds));
    if (live.sub.planId && (await db.select({ scope: subscriptionPlans.scope }).from(subscriptionPlans).where(eq(subscriptionPlans.id, live.sub.planId)))[0]?.scope === "selected") {
      conditions.push(inArray(books.id, db.select({ id: subscriptionPlanBooks.bookId }).from(subscriptionPlanBooks).where(eq(subscriptionPlanBooks.planId, live.sub.planId))));
    }
    const rows = await db.select({ id: books.id }).from(books).where(and(...conditions)).orderBy(desc(books.popularity)).limit(MEMBERSHIP_SHELF_LIMIT);
    membershipBooks = await booksByIds(rows.map((r) => r.id));
  }

  // Downloads for owned books: the book must offer the format and have that file.
  const downloads: PersonalLibrary["downloads"] = [];
  if (ownedIds.length) {
    const [flags, files] = await Promise.all([
      db.select({ id: books.id, epub: books.allowEpubDownload, pdf: books.allowPdfDownload, status: books.status }).from(books).where(inArray(books.id, ownedIds)),
      db.select({ bookId: bookFiles.bookId, format: bookFiles.format }).from(bookFiles).where(inArray(bookFiles.bookId, ownedIds)),
    ]);
    for (const b of owned) {
      const f = flags.find((x) => x.id === b.id);
      if (!f || f.status === "draft") continue;
      const formats = (["epub", "pdf"] as const).filter((fmt) => f[fmt] && files.some((x) => x.bookId === b.id && x.format === fmt));
      if (formats.length) downloads.push({ book: b, formats });
    }
  }

  return {
    inProgress: progressRows
      .filter((r) => cardById.has(r.bookId) && r.percent < 100)
      .map((r) => ({ book: cardById.get(r.bookId)!, percent: r.percent, updatedAt: r.updatedAt.toISOString() })),
    owned,
    membershipBooks,
    downloads,
    saved,
    memberships: subRows
      .filter(({ sub }) => sub.status !== "incomplete")
      .map(({ sub, planName }) => ({
        id: sub.id,
        provider: sub.provider,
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
