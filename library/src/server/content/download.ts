import "server-only";
import { eq } from "drizzle-orm";
import { canDownload, resolveAccess, type DownloadDecision } from "@/domain/entitlements";
import { db } from "@/server/db/client";
import { bookFiles, books, downloads } from "@/server/db/schema";
import { storage } from "@/server/storage";
import { loadViewerFacts, UUID_RE } from "./access";

export const DOWNLOAD_LIMIT = { count: 30, windowSeconds: 3600 };

export type DownloadOutcome =
  | { ok: true; bytes: Uint8Array; filename: string; contentType: string; via: Extract<DownloadDecision, { allowed: true }>["via"] }
  | { ok: false; status: 401 | 403 | 404; message: string };

/**
 * Decide and serve one download. Authorisation happens here, on every request, from the
 * session user and the book's settings (`canDownload`); nothing about the request is trusted.
 */
export async function downloadBook(userId: string | null, bookId: string, format: "epub" | "pdf", now = new Date()): Promise<DownloadOutcome> {
  if (!UUID_RE.test(bookId)) return { ok: false, status: 404, message: "Not found" };
  const [book] = await db.select().from(books).where(eq(books.id, bookId));
  if (!book) return { ok: false, status: 404, message: "Not found" };
  const viewer = await loadViewerFacts(userId, book.id);
  // Books the viewer may not know about (drafts, withdrawn titles they don't own) are 404.
  if (resolveAccess(book, viewer, now).level === "none") return { ok: false, status: 404, message: "Not found" };
  const decision = canDownload(book, viewer, format, now);
  if (!decision.allowed) {
    if (decision.why === "not_signed_in") return { ok: false, status: 401, message: "Sign in to download this book." };
    if (decision.why === "format_not_offered") return { ok: false, status: 403, message: `This book isn’t offered as a ${format.toUpperCase()} download.` };
    return { ok: false, status: 403, message: "Downloading this book needs a purchase or a membership that includes downloads." };
  }
  const file = (await db.select().from(bookFiles).where(eq(bookFiles.bookId, book.id))).find((f) => f.manifest.format === format);
  if (!file) return { ok: false, status: 404, message: `No ${format.toUpperCase()} file has been uploaded for this book yet.` };
  const bytes = await storage().get(file.storageKey);
  if (!bytes) return { ok: false, status: 404, message: "The file is missing." };
  await db.insert(downloads).values({ userId: userId!, bookId: book.id, format });
  return {
    ok: true,
    bytes,
    filename: `${book.slug}.${format}`,
    contentType: format === "epub" ? "application/epub+zip" : "application/pdf",
    via: decision.via,
  };
}
