import "server-only";
import { chapterAccess, epubPreviewShare } from "@/domain/preview";
import { epubBoundaryFor, pdfPagesFor, type ReadingContext } from "./access";
import { PREVIEW_END_HREF, resourceHref } from "./delivery";

export type ChapterStatus = "full" | "partial" | "locked";

/** EPUB hrefs here are relative to the reader manifest URL (/api/read/{id}/epub/manifest.json). */
export type ReaderInfo = {
  bookId: string;
  access: { level: "full" | "preview"; reason: string };
  epub: null | {
    sharePercent: number;
    chapters: { index: number; title: string; status: ChapterStatus; href: string | null; start: number; share: number }[];
    previewEndHref: string | null;
    toc: { title: string; depth: number; chapterIndex: number; status: ChapterStatus; href: string | null }[];
  };
  pdf: null | {
    pageCount: number;
    readablePages: number;
    toc: { title: string; page: number; depth: number; locked: boolean }[];
  };
};

/**
 * What the reader UI may show: the full table of contents with locked flags, so readers
 * can see the shape of the book. Locked entries carry no URL.
 */
export function readerInfo(rc: ReadingContext): ReaderInfo {
  const level = rc.access.level === "full" ? "full" : "preview";
  let epub: ReaderInfo["epub"] = null;
  if (rc.epub) {
    const m = rc.epub.manifest;
    const boundary = epubBoundaryFor(rc);
    const status = (i: number): ChapterStatus => chapterAccess(boundary, i).kind;
    const total = m.totalTextLength;
    epub = {
      sharePercent: level === "full" ? 100 : epubPreviewShare(m.chapters, boundary),
      // start/share: each chapter's position in the whole book (0..1), for progress display.
      chapters: m.chapters.map((c, i) => ({
        index: c.index,
        title: c.title,
        status: status(c.index),
        href: status(c.index) === "locked" ? null : resourceHref(c.path),
        start: total ? m.chapters.slice(0, i).reduce((s, x) => s + x.textLength, 0) / total : i / m.chapters.length,
        share: total ? c.textLength / total : 1 / m.chapters.length,
      })),
      previewEndHref: level === "full" ? null : PREVIEW_END_HREF,
      toc: m.toc.map((t) => {
        const s = status(t.chapterIndex);
        const path = m.chapters[t.chapterIndex]?.path;
        return {
          title: t.title,
          depth: t.depth,
          chapterIndex: t.chapterIndex,
          status: s,
          href: s === "locked" || !path ? null : resourceHref(path) + (t.fragment ? `#${encodeURIComponent(t.fragment)}` : ""),
        };
      }),
    };
  }
  let pdf: ReaderInfo["pdf"] = null;
  if (rc.pdf) {
    const readable = pdfPagesFor(rc);
    pdf = {
      pageCount: rc.pdf.manifest.pageCount,
      readablePages: readable,
      toc: rc.pdf.manifest.toc.map((t) => ({ ...t, locked: t.page > readable })),
    };
  }
  return { bookId: rc.book.id, access: { level, reason: rc.access.reason }, epub, pdf };
}
