import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { resolveAccess, type Access, type SubscriptionFacts, type ViewerFacts } from "@/domain/entitlements";
import { chapterAccess, epubPreviewBoundary, pdfPreviewPages, type EpubBoundary, type PreviewSettings } from "@/domain/preview";
import { db } from "@/server/db/client";
import {
  bookFiles,
  books,
  entitlements,
  subscriptionPlanBooks,
  subscriptionPlans,
  subscriptions,
  users,
  type EpubManifest,
  type PdfManifest,
} from "@/server/db/schema";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BookRow = typeof books.$inferSelect;
export type FileRow = typeof bookFiles.$inferSelect;

/** Everything the server knows about a viewer that matters for one book. */
export async function loadViewerFacts(userId: string | null, bookId: string): Promise<ViewerFacts> {
  if (!userId) return { userId: null, isAdmin: false, ownsBook: false, subscriptions: [] };
  const [[user], owned, subs] = await Promise.all([
    db.select({ role: users.role }).from(users).where(eq(users.id, userId)),
    db
      .select({ id: entitlements.id })
      .from(entitlements)
      .where(and(eq(entitlements.userId, userId), eq(entitlements.bookId, bookId), isNull(entitlements.revokedAt)))
      .limit(1),
    db
      .select({
        status: subscriptions.status,
        currentPeriodEnd: subscriptions.currentPeriodEnd,
        planId: subscriptionPlans.id,
        scope: subscriptionPlans.scope,
        allowsDownloads: subscriptionPlans.allowsDownloads,
      })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
      .where(eq(subscriptions.userId, userId)),
  ]);
  if (!user) return { userId: null, isAdmin: false, ownsBook: false, subscriptions: [] };

  const selectedPlanIds = subs.filter((s) => s.scope === "selected").map((s) => s.planId);
  const planBooks = selectedPlanIds.length
    ? await db
        .select({ planId: subscriptionPlanBooks.planId, bookId: subscriptionPlanBooks.bookId })
        .from(subscriptionPlanBooks)
        .where(and(inArray(subscriptionPlanBooks.planId, selectedPlanIds), eq(subscriptionPlanBooks.bookId, bookId)))
    : [];

  return {
    userId,
    isAdmin: user.role === "admin",
    ownsBook: owned.length > 0,
    subscriptions: subs.map(
      (s): SubscriptionFacts => ({
        status: s.status,
        currentPeriodEnd: s.currentPeriodEnd,
        plan: {
          scope: s.scope,
          allowsDownloads: s.allowsDownloads,
          bookIds: planBooks.filter((p) => p.planId === s.planId).map((p) => p.bookId),
        },
      }),
    ),
  };
}

export function previewSettings(book: BookRow): PreviewSettings {
  return {
    mode: book.previewMode,
    percent: book.previewPercent,
    chapters: book.previewChapters,
    manual: book.previewManual ?? null,
  };
}

export type ReadingContext = {
  book: BookRow;
  access: Access;
  viewer: ViewerFacts;
  epub: (FileRow & { manifest: EpubManifest }) | null;
  pdf: (FileRow & { manifest: PdfManifest }) | null;
};

/**
 * Load a book and decide access for this viewer. Returns null when the book does not
 * exist or the viewer may not know it exists (drafts, archived titles they don't own),
 * so callers answer 404 in both cases and don't leak which ids are real.
 */
export async function loadReadingContext(bookId: string, userId: string | null, now = new Date()): Promise<ReadingContext | null> {
  if (!UUID_RE.test(bookId)) return null;
  const [book] = await db.select().from(books).where(eq(books.id, bookId));
  if (!book) return null;
  const viewer = await loadViewerFacts(userId, book.id);
  const access = resolveAccess(book, viewer, now);
  if (access.level === "none") return null;
  const files = await db.select().from(bookFiles).where(eq(bookFiles.bookId, book.id));
  const epub = files.find((f) => f.manifest.format === "epub") as ReadingContext["epub"] | undefined;
  const pdf = files.find((f) => f.manifest.format === "pdf") as ReadingContext["pdf"] | undefined;
  return { book, access, viewer, epub: epub ?? null, pdf: pdf ?? null };
}

/** EPUB boundary for this viewer: everything for full access, the preview otherwise. */
export function epubBoundaryFor(ctx: ReadingContext): EpubBoundary {
  const chapters = ctx.epub!.manifest.chapters;
  if (ctx.access.level === "full") return { fullChapters: chapters.length, partial: null };
  return epubPreviewBoundary(chapters, previewSettings(ctx.book));
}

export function pdfPagesFor(ctx: ReadingContext): number {
  const m = ctx.pdf!.manifest;
  if (ctx.access.level === "full") return m.pageCount;
  return pdfPreviewPages(m.pageCount, m.toc, previewSettings(ctx.book));
}

/** Is a (chapter, block) position inside what this viewer may read? */
export function positionReadable(boundary: EpubBoundary, chapterIndex: number, blockIndex: number): boolean {
  const a = chapterAccess(boundary, chapterIndex);
  if (a.kind === "full") return true;
  if (a.kind === "partial") return blockIndex < a.blockLimit;
  return false;
}

/** Chapters that appear in the reading order for this viewer (fully or partly readable). */
export function readableChapterCount(boundary: EpubBoundary): number {
  return boundary.partial ? boundary.partial.chapterIndex + 1 : boundary.fullChapters;
}
