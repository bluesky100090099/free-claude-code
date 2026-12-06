import "server-only";
import { currencyForNewItems } from "@/server/settings/store";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { epubPreviewBoundary, epubPreviewShare, pdfPreviewPages, type PreviewSettings } from "@/domain/preview";
import { buildEpubManifest, EpubError, openEpub } from "@/server/content/epub";
import { buildPdfManifest, openPdf, PdfError } from "@/server/content/pdf";
import { db } from "@/server/db/client";
import {
  bookContributors,
  bookFiles,
  bookGenres,
  books,
  contributors,
  entitlements,
  genres,
  orderItems,
  orders,
  subscriptionPlanBooks,
  subscriptionPlans,
  subscriptions,
  publishers,
  type EpubManifest,
  type FileManifest,
  type PdfManifest,
} from "@/server/db/schema";
import { newKey, storage } from "@/server/storage";
import { audit } from "./audit";
import { AdminInputError, parsePrice, parseWith, SLUG_RE, slugify, toStoredAmount } from "./errors";
import type { Admin } from "./guard";

export type BookRow = typeof books.$inferSelect;
export type BookStatus = BookRow["status"];
type Ctx = { ip?: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Upload limits. Vercel's default request body limit (4.5 MB) is lower; see ARCHITECTURE. */
export const UPLOAD_LIMITS = {
  bookBytes: 100 * 1024 * 1024,
  coverBytes: 5 * 1024 * 1024,
} as const;

async function loadBook(bookId: string): Promise<BookRow> {
  if (!UUID.test(bookId)) throw new AdminInputError("That book doesn’t exist.");
  const [book] = await db.select().from(books).where(eq(books.id, bookId));
  if (!book) throw new AdminInputError("That book doesn’t exist.");
  return book;
}

// ─── Listing ───────────────────────────────────────────────────────────────────────────────

export async function adminListBooks(opts: { status?: BookStatus; q?: string } = {}) {
  const where = [];
  if (opts.status) where.push(eq(books.status, opts.status));
  const q = opts.q?.trim().slice(0, 100);
  if (q) {
    const term = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(books.title, term), ilike(books.slug, term))!);
  }
  const rows = await db
    .select({
      id: books.id,
      slug: books.slug,
      title: books.title,
      status: books.status,
      priceCents: books.priceCents,
      currency: books.currency,
      updatedAt: books.updatedAt,
      coverColor: books.coverColor,
      coverAccent: books.coverAccent,
      hasCover: sql<boolean>`${books.coverKey} is not null`,
    })
    .from(books)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(books.updatedAt))
    .limit(500);
  const ids = rows.map((r) => r.id);
  const [files, people] = ids.length
    ? await Promise.all([
        db.select({ bookId: bookFiles.bookId, format: bookFiles.format }).from(bookFiles).where(inArray(bookFiles.bookId, ids)),
        db
          .select({ bookId: bookContributors.bookId, name: contributors.name, role: bookContributors.role })
          .from(bookContributors)
          .innerJoin(contributors, eq(contributors.id, bookContributors.contributorId))
          .where(inArray(bookContributors.bookId, ids))
          .orderBy(asc(bookContributors.position)),
      ])
    : [[], []];
  return rows.map((r) => ({
    ...r,
    formats: files.filter((f) => f.bookId === r.id).map((f) => f.format),
    authors: people.filter((p) => p.bookId === r.id && p.role === "author").map((p) => p.name),
  }));
}

export async function adminGetBook(bookId: string) {
  if (!UUID.test(bookId)) return null;
  const [book] = await db.select().from(books).where(eq(books.id, bookId));
  if (!book) return null;
  const [files, credits, bookGenreRows, [entCount]] = await Promise.all([
    db.select().from(bookFiles).where(eq(bookFiles.bookId, bookId)),
    db
      .select({ contributorId: bookContributors.contributorId, role: bookContributors.role, position: bookContributors.position, name: contributors.name })
      .from(bookContributors)
      .innerJoin(contributors, eq(contributors.id, bookContributors.contributorId))
      .where(eq(bookContributors.bookId, bookId))
      .orderBy(asc(bookContributors.position)),
    db.select({ genreId: bookGenres.genreId }).from(bookGenres).where(eq(bookGenres.bookId, bookId)),
    db.select({ n: sql<number>`count(*)::int` }).from(entitlements).where(eq(entitlements.bookId, bookId)),
  ]);
  return {
    book,
    files: files.map(({ manifest, ...f }) => ({ ...f, summary: manifestSummary(manifest) })),
    manifests: { epub: (files.find((f) => f.format === "epub")?.manifest as EpubManifest | undefined) ?? null, pdf: (files.find((f) => f.format === "pdf")?.manifest as PdfManifest | undefined) ?? null },
    credits,
    genreIds: bookGenreRows.map((g) => g.genreId),
    entitlementCount: entCount.n,
  };
}

function manifestSummary(m: FileManifest): string {
  return m.format === "epub" ? `${m.chapters.length} sections, ${m.toc.length} table-of-contents entries` : `${m.pageCount} pages`;
}

// ─── Create, edit ──────────────────────────────────────────────────────────────────────────

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .transform((v) => (v === "" ? null : v));
const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #4a3424.");

export const bookMetadataSchema = z.object({
  title: z.string().trim().min(1, "A title is required.").max(200, "Use at most 200 characters."),
  subtitle: optionalText(200),
  slug: z.string().trim().toLowerCase().min(1, "A URL slug is required.").max(100, "Use at most 100 characters.").regex(SLUG_RE, "Use lowercase letters, digits and single hyphens."),
  description: z.string().trim().max(500, "Keep the short description under 500 characters."),
  synopsis: z.string().trim().max(20_000, "The synopsis is too long (20,000 characters at most)."),
  language: z.string().trim().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "Use a language code such as en, fr or pt-BR."),
  publishedOn: z
    .string()
    .trim()
    .refine((v) => v === "" || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), "Use a date like 2026-03-01.")
    .transform((v) => (v === "" ? null : v)),
  pageCount: z
    .string()
    .trim()
    .refine((v) => v === "" || (/^\d{1,5}$/.test(v) && Number(v) > 0), "Enter a whole number of pages.")
    .transform((v) => (v === "" ? null : Number(v))),
  price: z
    .string()
    .refine((v) => parsePrice(v) !== null, "Enter a price such as 4.99 (or 0 for free).")
    .transform((v) => parsePrice(v)!),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter currency code such as USD."),
  coverColor: colour,
  coverAccent: colour,
  allowOnlineReading: z.boolean(),
  allowEpubDownload: z.boolean(),
  allowPdfDownload: z.boolean(),
  subscriptionEligible: z.boolean(),
  purchasable: z.boolean(),
  featured: z.boolean(),
}).superRefine((v, ctx) => {
  // Price 0 means free for everyone, which contradicts “not sold individually”.
  if (toStoredAmount(v.price, v.currency) === null) {
    ctx.addIssue({ code: "custom", path: ["price"], message: `${v.currency} has no decimal places: enter a whole amount.` });
  }
  if (v.price === 0 && !v.purchasable) {
    ctx.addIssue({ code: "custom", path: ["price"], message: "A price of 0 makes the book free for everyone. Set a price, or tick “Sold individually” to give it away." });
  }
});
export type BookMetadataInput = z.input<typeof bookMetadataSchema>;

async function slugTaken(slug: string, exceptId?: string) {
  const [hit] = await db
    .select({ id: books.id })
    .from(books)
    .where(exceptId ? and(eq(books.slug, slug), ne(books.id, exceptId)) : eq(books.slug, slug));
  return Boolean(hit);
}

async function defaultPublisherId(): Promise<string> {
  const [first] = await db.select({ id: publishers.id }).from(publishers).orderBy(asc(publishers.createdAt)).limit(1);
  if (first) return first.id;
  const [created] = await db
    .insert(publishers)
    .values({ slug: "independent", name: "Independent" })
    .onConflictDoUpdate({ target: publishers.slug, set: { name: sql`excluded.name` } })
    .returning({ id: publishers.id });
  return created.id;
}

/** New books always start as private drafts. */
export async function createDraftBook(admin: Admin, input: { title: string }, ctx: Ctx = {}): Promise<{ id: string }> {
  const title = parseWith(bookMetadataSchema.shape.title, input.title);
  const base = slugify(title) || "untitled";
  let slug = base;
  for (let i = 2; await slugTaken(slug); i++) slug = `${base}-${i}`.slice(0, 100);
  const publisherId = await defaultPublisherId();
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(books).values({ title, slug, publisherId, status: "draft", priceCents: 0, currency: await currencyForNewItems() }).returning({ id: books.id });
    await audit(admin, { action: "book.created", targetType: "book", targetId: row.id, summary: `Created draft “${title}”`, details: { slug } }, { tx, ip: ctx.ip });
    return row;
  });
}

export async function updateBookMetadata(admin: Admin, bookId: string, input: BookMetadataInput, ctx: Ctx = {}) {
  const book = await loadBook(bookId);
  const v = parseWith(bookMetadataSchema, input);
  if (await slugTaken(v.slug, bookId)) throw new AdminInputError("Please correct the highlighted fields.", { slug: "Another book already uses this URL slug." });
  if (book.status !== "draft" && v.slug !== book.slug) {
    throw new AdminInputError("Please correct the highlighted fields.", { slug: "The URL of a published or archived book can’t change: links to it would break." });
  }
  const { price, ...rest } = v;
  const next = { ...rest, priceCents: toStoredAmount(price, rest.currency)! };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => String(next[k] ?? "") !== String(book[k] ?? ""));
  if (book.status === "published") {
    const problems = publishProblems({ ...book, ...next }, await filesOf(bookId));
    if (problems.length) throw new AdminInputError(`A published book must stay complete: ${problems.join(" ")}`);
  }
  await db.transaction(async (tx) => {
    await tx.update(books).set(next).where(eq(books.id, bookId));
    await audit(admin, { action: "book.updated", targetType: "book", targetId: bookId, summary: `Edited “${v.title}”`, details: { fields: changed } }, { tx, ip: ctx.ip });
  });
  return { changed };
}

// ─── Status ────────────────────────────────────────────────────────────────────────────────

async function filesOf(bookId: string) {
  return db.select({ format: bookFiles.format, manifest: bookFiles.manifest }).from(bookFiles).where(eq(bookFiles.bookId, bookId));
}

/** What stops a book from being published. Empty = ready. */
export function publishProblems(book: Pick<BookRow, "title" | "slug" | "description" | "priceCents" | "purchasable" | "subscriptionEligible" | "allowOnlineReading" | "currency">, files: { format: string }[]): string[] {
  const p: string[] = [];
  if (!book.title.trim()) p.push("Add a title.");
  if (!SLUG_RE.test(book.slug)) p.push("Fix the URL slug.");
  if (!book.description.trim()) p.push("Add a short description for the store.");
  if (files.length === 0) p.push("Upload an EPUB or PDF file.");
  if (!/^[A-Z]{3}$/.test(book.currency)) p.push("Set a three-letter currency code.");
  if (book.priceCents < 0) p.push("The price can’t be negative.");
  if (!book.allowOnlineReading) p.push("Turn on online reading: it’s how readers open the book and its preview.");
  if (book.priceCents > 0 && !book.purchasable && !book.subscriptionEligible) p.push("A paid book must be sold individually or included in memberships.");
  return p;
}

const TRANSITIONS: Record<BookStatus, BookStatus[]> = {
  draft: ["published", "archived"],
  published: ["draft", "archived"],
  archived: ["published", "draft"],
};

/**
 * Publish, unpublish (back to draft) or archive. Readers who own a book keep it when it is
 * archived; unpublishing to draft would hide it from them, so it is refused once anyone has
 * access through a purchase or grant.
 */
export async function setBookStatus(admin: Admin, bookId: string, target: BookStatus, ctx: Ctx = {}) {
  const book = await loadBook(bookId);
  if (book.status === target) return { status: target };
  if (!TRANSITIONS[book.status].includes(target)) throw new AdminInputError(`A ${book.status} book can’t be moved to ${target}.`);
  if (target === "published") {
    const problems = publishProblems(book, await filesOf(bookId));
    if (problems.length) throw new AdminInputError(`This book isn’t ready to publish. ${problems.join(" ")}`);
  }
  if (target === "draft") {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(entitlements)
      .where(and(eq(entitlements.bookId, bookId), sql`${entitlements.revokedAt} is null`));
    if (n > 0) {
      throw new AdminInputError(`${n === 1 ? "A reader has" : `${n} readers have`} access to this book. Archive it instead: archiving removes it from the store but keeps it in their libraries.`);
    }
  }
  const verb = { published: "Published", draft: "Moved to drafts", archived: "Archived" }[target];
  await db.transaction(async (tx) => {
    await tx.update(books).set({ status: target, publishedOn: target === "published" && !book.publishedOn ? new Date().toISOString().slice(0, 10) : book.publishedOn }).where(eq(books.id, bookId));
    await audit(admin, { action: `book.${target === "draft" ? "unpublished" : target}`, targetType: "book", targetId: bookId, summary: `${verb} “${book.title}”`, details: { from: book.status, to: target } }, { tx, ip: ctx.ip });
  });
  return { status: target };
}

/** Only drafts nobody has bought or been granted can be deleted; everything else is archived. */
export async function deleteDraftBook(admin: Admin, bookId: string, ctx: Ctx = {}) {
  const book = await loadBook(bookId);
  if (book.status !== "draft") throw new AdminInputError("Only drafts can be deleted. Archive published books instead.");
  const [[ent], [item]] = await Promise.all([
    db.select({ id: entitlements.id }).from(entitlements).where(eq(entitlements.bookId, bookId)).limit(1),
    db.select({ id: orderItems.orderId }).from(orderItems).where(eq(orderItems.bookId, bookId)).limit(1),
  ]);
  if (ent || item) throw new AdminInputError("This book has orders or access records, so it can’t be deleted. Archive it instead.");
  const files = await db.select({ key: bookFiles.storageKey }).from(bookFiles).where(eq(bookFiles.bookId, bookId));
  await db.transaction(async (tx) => {
    await tx.delete(books).where(eq(books.id, bookId));
    await audit(admin, { action: "book.deleted", targetType: "book", targetId: bookId, summary: `Deleted draft “${book.title}”`, details: { slug: book.slug } }, { tx, ip: ctx.ip });
  });
  for (const key of [...files.map((f) => f.key), book.coverKey].filter(Boolean) as string[]) await storage().delete(key).catch(() => {});
}

// ─── Contributors & genres on a book ───────────────────────────────────────────────────────

const ROLES = ["author", "editor", "translator", "illustrator", "narrator"] as const;
const creditsSchema = z
  .array(z.object({ contributorId: z.string().regex(UUID, "Choose a contributor."), role: z.enum(ROLES, "Choose a role.") }))
  .max(30, "A book can list at most 30 contributors.");

export async function setBookContributors(admin: Admin, bookId: string, input: { contributorId: string; role: string }[], ctx: Ctx = {}) {
  const book = await loadBook(bookId);
  const credits = parseWith(creditsSchema, input);
  const seen = new Set<string>();
  for (const c of credits) {
    const k = `${c.contributorId}:${c.role}`;
    if (seen.has(k)) throw new AdminInputError("The same person is listed twice in the same role.");
    seen.add(k);
  }
  const ids = [...new Set(credits.map((c) => c.contributorId))];
  if (ids.length) {
    const found = await db.select({ id: contributors.id }).from(contributors).where(inArray(contributors.id, ids));
    if (found.length !== ids.length) throw new AdminInputError("One of the contributors no longer exists. Reload the page and try again.");
  }
  if (book.status === "published" && !credits.some((c) => c.role === "author")) {
    throw new AdminInputError("A published book needs at least one author.");
  }
  await db.transaction(async (tx) => {
    await tx.delete(bookContributors).where(eq(bookContributors.bookId, bookId));
    if (credits.length) await tx.insert(bookContributors).values(credits.map((c, i) => ({ bookId, contributorId: c.contributorId, role: c.role, position: i })));
    await audit(admin, { action: "book.contributors_set", targetType: "book", targetId: bookId, summary: `Updated contributors of “${book.title}”`, details: { credits } }, { tx, ip: ctx.ip });
  });
}

export async function setBookGenres(admin: Admin, bookId: string, genreIds: string[], ctx: Ctx = {}) {
  const book = await loadBook(bookId);
  const ids = [...new Set(genreIds)];
  if (ids.length > 20 || ids.some((id) => !UUID.test(id))) throw new AdminInputError("Choose categories from the list.");
  if (ids.length) {
    const found = await db.select({ id: genres.id }).from(genres).where(inArray(genres.id, ids));
    if (found.length !== ids.length) throw new AdminInputError("One of the categories no longer exists. Reload the page and try again.");
  }
  await db.transaction(async (tx) => {
    await tx.delete(bookGenres).where(eq(bookGenres.bookId, bookId));
    if (ids.length) await tx.insert(bookGenres).values(ids.map((genreId) => ({ bookId, genreId })));
    await audit(admin, { action: "book.genres_set", targetType: "book", targetId: bookId, summary: `Updated categories of “${book.title}”`, details: { genreIds: ids } }, { tx, ip: ctx.ip });
  });
}

// ─── Free preview ──────────────────────────────────────────────────────────────────────────

const int = (label: string, min: number, max: number) =>
  z.coerce.number({ error: `${label} must be a number.` }).int(`${label} must be a whole number.`).min(min, `${label} must be at least ${min}.`).max(max, `${label} must be at most ${max}.`);

export const previewSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("percent"), percent: int("The percentage", 0, 100) }),
  z.object({ mode: z.literal("chapters"), chapters: int("The number of chapters", 0, 10_000) }),
  z.object({
    mode: z.literal("manual"),
    chapterIndex: int("The chapter", 0, 100_000).optional(),
    blockIndex: int("The paragraph", 0, 1_000_000).optional(),
    page: int("The page", 0, 1_000_000).optional(),
  }),
]);
export type PreviewInput = z.input<typeof previewSchema>;

export type PreviewSummary = { epub: string | null; pdf: string | null; empty: boolean };

/** What a visitor without access gets, in words, for each uploaded format. */
export function describePreview(settings: PreviewSettings, m: { epub: EpubManifest | null; pdf: PdfManifest | null }): PreviewSummary {
  let empty = true;
  let epub: string | null = null;
  if (m.epub) {
    const b = epubPreviewBoundary(m.epub.chapters, settings);
    const share = epubPreviewShare(m.epub.chapters, b);
    if (b.fullChapters > 0 || b.partial) empty = false;
    const parts = [`${b.fullChapters} of ${m.epub.chapters.length} sections in full`];
    if (b.partial) parts.push(`plus the first ${b.partial.blockLimit} paragraph${b.partial.blockLimit === 1 ? "" : "s"} of section ${b.partial.chapterIndex + 1}`);
    epub = `EPUB: ${parts.join(", ")} (${share === 0 && !empty ? "under 1%" : `about ${share}%`} of the text).`;
  }
  let pdf: string | null = null;
  if (m.pdf) {
    const pages = pdfPreviewPages(m.pdf.pageCount, m.pdf.toc, settings);
    if (pages > 0) empty = false;
    pdf = pages === 0 ? "PDF: no pages." : `PDF: pages 1–${pages} of ${m.pdf.pageCount}.`;
  }
  return { epub, pdf, empty };
}

export async function updatePreview(admin: Admin, bookId: string, input: PreviewInput, ctx: Ctx = {}) {
  const book = await loadBook(bookId);
  const v = parseWith(previewSchema, input);
  const files = await filesOf(bookId);
  const epub = (files.find((f) => f.format === "epub")?.manifest as EpubManifest | undefined) ?? null;
  const pdf = (files.find((f) => f.format === "pdf")?.manifest as PdfManifest | undefined) ?? null;

  let values: Pick<BookRow, "previewMode" | "previewPercent" | "previewChapters" | "previewManual">;
  if (v.mode === "percent") values = { previewMode: "percent", previewPercent: v.percent, previewChapters: book.previewChapters, previewManual: book.previewManual };
  else if (v.mode === "chapters") {
    if (epub && v.chapters > epub.chapters.length) throw new AdminInputError("Please correct the highlighted fields.", { chapters: `The EPUB has ${epub.chapters.length} sections.` });
    values = { previewMode: "chapters", previewPercent: book.previewPercent, previewChapters: v.chapters, previewManual: book.previewManual };
  } else {
    if (!epub && !pdf) throw new AdminInputError("Upload a file before choosing an exact preview boundary.");
    const fields: Record<string, string> = {};
    const manual: { chapterIndex?: number; blockIndex?: number; page?: number } = {};
    if (epub) {
      if (v.chapterIndex === undefined) fields.chapterIndex = "Choose the section where the EPUB preview ends.";
      else if (v.chapterIndex >= epub.chapters.length) fields.chapterIndex = `The EPUB has sections 1–${epub.chapters.length}.`;
      else {
        manual.chapterIndex = v.chapterIndex;
        const blocks = epub.chapters[v.chapterIndex].blockLengths.length;
        if (v.blockIndex !== undefined) {
          if (v.blockIndex > blocks) fields.blockIndex = `That section has ${blocks} paragraphs.`;
          else manual.blockIndex = v.blockIndex;
        }
      }
    }
    if (pdf) {
      if (v.page === undefined) fields.page = "Choose the last PDF page of the preview.";
      else if (v.page > pdf.pageCount) fields.page = `The PDF has ${pdf.pageCount} pages.`;
      else manual.page = v.page;
    }
    if (Object.keys(fields).length) throw new AdminInputError("Please correct the highlighted fields.", fields);
    values = { previewMode: "manual", previewPercent: book.previewPercent, previewChapters: book.previewChapters, previewManual: manual };
  }
  const summary = describePreview({ mode: values.previewMode, percent: values.previewPercent, chapters: values.previewChapters, manual: values.previewManual ?? null }, { epub, pdf });
  await db.transaction(async (tx) => {
    await tx.update(books).set(values).where(eq(books.id, bookId));
    await audit(admin, { action: "book.preview_set", targetType: "book", targetId: bookId, summary: `Changed the free preview of “${book.title}”`, details: { ...v, result: [summary.epub, summary.pdf].filter(Boolean) } }, { tx, ip: ctx.ip });
  });
  return summary;
}

// ─── Files ─────────────────────────────────────────────────────────────────────────────────

const isZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const isPdf = (b: Uint8Array) => Buffer.from(b.subarray(0, 1024)).indexOf("%PDF-") !== -1;

function safeFilename(name: string, format: "epub" | "pdf") {
  const base = name.split(/[\\/]/).pop()!.replace(/[^\w.\- ()]+/g, "_").slice(0, 120);
  return base.toLowerCase().endsWith(`.${format}`) ? base : `${base || "book"}.${format}`;
}

/**
 * Validate and store a book file privately, replacing any previous file of that format.
 * The same parsers the reader uses (openEpub/openPdf + manifest builders) must accept the
 * file, so anything stored here can be served with the existing access checks.
 */
export async function attachBookFile(admin: Admin, bookId: string, format: "epub" | "pdf", bytes: Uint8Array, filename: string, ctx: Ctx = {}) {
  const book = await loadBook(bookId);
  if (bytes.byteLength === 0) throw new AdminInputError("The file is empty.");
  if (bytes.byteLength > UPLOAD_LIMITS.bookBytes) throw new AdminInputError(`Files can be at most ${UPLOAD_LIMITS.bookBytes / 1024 / 1024} MB.`);
  const lower = filename.toLowerCase();
  if (!lower.endsWith(`.${format}`)) throw new AdminInputError(`Choose a .${format} file.`);

  let manifest: FileManifest;
  try {
    if (format === "epub") {
      if (!isZip(bytes)) throw new EpubError("This isn’t an EPUB file (it isn’t a ZIP package).");
      manifest = await buildEpubManifest(await openEpub(bytes));
      if (manifest.chapters.length === 0) throw new EpubError("The EPUB has no readable chapters.");
    } else {
      if (!isPdf(bytes)) throw new PdfError("This isn’t a PDF file.");
      manifest = await buildPdfManifest(await openPdf(bytes));
      if (manifest.pageCount === 0) throw new PdfError("The PDF has no pages.");
    }
  } catch (e) {
    if (e instanceof EpubError || e instanceof PdfError) throw new AdminInputError(`The ${format.toUpperCase()} couldn’t be used: ${e.message}`);
    throw new AdminInputError(`The ${format.toUpperCase()} couldn’t be read. Check that it opens in a reading app and isn’t protected with DRM or a password.`);
  }

  const key = newKey("books", format);
  await storage().put(key, bytes, format === "epub" ? "application/epub+zip" : "application/pdf");
  const values = {
    bookId,
    format,
    storageKey: key,
    sizeBytes: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    originalFilename: safeFilename(filename, format),
    manifest,
  } as const;
  let oldKey: string | null = null;
  try {
    await db.transaction(async (tx) => {
      const [old] = await tx.select({ id: bookFiles.id, key: bookFiles.storageKey }).from(bookFiles).where(and(eq(bookFiles.bookId, bookId), eq(bookFiles.format, format))).for("update");
      if (old) {
        oldKey = old.key;
        await tx.update(bookFiles).set(values).where(eq(bookFiles.id, old.id));
      } else await tx.insert(bookFiles).values(values);
      await audit(admin, { action: old ? "book_file.replaced" : "book_file.uploaded", targetType: "book_file", targetId: bookId, summary: `${old ? "Replaced" : "Uploaded"} the ${format.toUpperCase()} of “${book.title}”`, details: { format, sizeBytes: values.sizeBytes, sha256: values.sha256, filename: values.originalFilename } }, { tx, ip: ctx.ip });
    });
  } catch (e) {
    await storage().delete(key).catch(() => {});
    throw e;
  }
  if (oldKey) await storage().delete(oldKey).catch(() => {});
  return { format, summary: manifestSummary(manifest), sizeBytes: values.sizeBytes };
}

export async function removeBookFile(admin: Admin, bookId: string, format: "epub" | "pdf", ctx: Ctx = {}) {
  const book = await loadBook(bookId);
  const files = await db.select({ id: bookFiles.id, format: bookFiles.format, key: bookFiles.storageKey }).from(bookFiles).where(eq(bookFiles.bookId, bookId));
  const file = files.find((f) => f.format === format);
  if (!file) throw new AdminInputError(`This book has no ${format.toUpperCase()} file.`);
  if (book.status === "published" && files.length === 1) throw new AdminInputError("A published book needs at least one file. Upload a replacement or unpublish the book first.");
  await db.transaction(async (tx) => {
    await tx.delete(bookFiles).where(eq(bookFiles.id, file.id));
    await audit(admin, { action: "book_file.removed", targetType: "book_file", targetId: bookId, summary: `Removed the ${format.toUpperCase()} of “${book.title}”`, details: { format } }, { tx, ip: ctx.ip });
  });
  await storage().delete(file.key).catch(() => {});
}

// ─── Cover ─────────────────────────────────────────────────────────────────────────────────

export function sniffImage(b: Uint8Array): { type: string; ext: string } | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return { type: "image/png", ext: "png" };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: "image/jpeg", ext: "jpg" };
  if (b.length > 12 && Buffer.from(b.subarray(0, 4)).toString("latin1") === "RIFF" && Buffer.from(b.subarray(8, 12)).toString("latin1") === "WEBP") return { type: "image/webp", ext: "webp" };
  return null;
}

/** Covers are stored privately like book files and served through /api/covers (published) or the admin route. */
export async function setCover(admin: Admin, bookId: string, bytes: Uint8Array, ctx: Ctx = {}) {
  const book = await loadBook(bookId);
  if (bytes.byteLength === 0) throw new AdminInputError("The image is empty.");
  if (bytes.byteLength > UPLOAD_LIMITS.coverBytes) throw new AdminInputError("Cover images can be at most 5 MB.");
  const kind = sniffImage(bytes);
  if (!kind) throw new AdminInputError("Use a PNG, JPEG or WebP image. (SVG and other formats aren’t accepted.)");
  const key = newKey("covers", kind.ext);
  await storage().put(key, bytes, kind.type);
  try {
    await db.transaction(async (tx) => {
      await tx.update(books).set({ coverKey: key }).where(eq(books.id, bookId));
      await audit(admin, { action: book.coverKey ? "cover.replaced" : "cover.uploaded", targetType: "cover", targetId: bookId, summary: `${book.coverKey ? "Replaced" : "Uploaded"} the cover of “${book.title}”`, details: { type: kind.type, sizeBytes: bytes.byteLength } }, { tx, ip: ctx.ip });
    });
  } catch (e) {
    await storage().delete(key).catch(() => {});
    throw e;
  }
  if (book.coverKey) await storage().delete(book.coverKey).catch(() => {});
}

export async function removeCover(admin: Admin, bookId: string, ctx: Ctx = {}) {
  const book = await loadBook(bookId);
  if (!book.coverKey) return;
  await db.transaction(async (tx) => {
    await tx.update(books).set({ coverKey: null }).where(eq(books.id, bookId));
    await audit(admin, { action: "cover.removed", targetType: "cover", targetId: bookId, summary: `Removed the cover of “${book.title}” (the generated cover is shown instead)` }, { tx, ip: ctx.ip });
  });
  await storage().delete(book.coverKey).catch(() => {});
}

/**
 * Who a status change affects, shown next to the status buttons. Owners (bought or
 * granted) keep an archived book; members reading it through a membership lose it; a
 * book with owners can't go back to draft at all.
 */
export async function bookStatusImpact(bookId: string, now = new Date()) {
  const { isSubscriptionLive } = await import("@/domain/entitlements");
  const [book] = await db.select({ subscriptionEligible: books.subscriptionEligible }).from(books).where(eq(books.id, bookId));
  const ownerRows = await db
    .selectDistinct({ userId: entitlements.userId })
    .from(entitlements)
    .where(and(eq(entitlements.bookId, bookId), sql`${entitlements.revokedAt} is null`));
  const owners = new Set(ownerRows.map((r) => r.userId));
  let members = 0;
  if (book?.subscriptionEligible) {
    const subs = await db
      .select({ userId: subscriptions.userId, status: subscriptions.status, currentPeriodEnd: subscriptions.currentPeriodEnd, scope: subscriptionPlans.scope, planId: subscriptions.planId })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
      .where(inArray(subscriptions.status, ["active", "trialing", "past_due", "canceled"]));
    const selected = new Set(
      (await db.select({ planId: subscriptionPlanBooks.planId }).from(subscriptionPlanBooks).where(eq(subscriptionPlanBooks.bookId, bookId))).map((r) => r.planId),
    );
    const affected = new Set<string>();
    for (const s of subs) {
      if (owners.has(s.userId)) continue;
      if (s.scope === "selected" && !selected.has(s.planId)) continue;
      if (isSubscriptionLive({ status: s.status, currentPeriodEnd: s.currentPeriodEnd, plan: { scope: "all_eligible", allowsDownloads: false, bookIds: [] } }, now)) affected.add(s.userId);
    }
    members = affected.size;
  }
  const [{ n: pending }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(eq(orderItems.bookId, bookId), eq(orders.status, "pending")));
  return { owners: owners.size, members, pendingCheckouts: pending };
}
