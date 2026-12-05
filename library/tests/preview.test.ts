import { describe, expect, it } from "vitest";
import {
  chapterAccess,
  epubPreviewBoundary,
  epubPreviewShare,
  pdfPreviewPages,
  type PreviewSettings,
} from "@/domain/preview";

const ch = (...blocks: number[]) => ({ textLength: blocks.reduce((a, b) => a + b, 0), blockLengths: blocks });
// Four chapters of 100 chars each, 4 blocks of 25.
const book = [ch(25, 25, 25, 25), ch(25, 25, 25, 25), ch(25, 25, 25, 25), ch(25, 25, 25, 25)];
const pct = (percent: number): PreviewSettings => ({ mode: "percent", percent, chapters: null, manual: null });

describe("epubPreviewBoundary — percent", () => {
  it("defaults to half the book at 50%", () => {
    const b = epubPreviewBoundary(book, pct(50));
    expect(b).toEqual({ fullChapters: 2, partial: null });
    expect(epubPreviewShare(book, b)).toBe(50);
  });

  it("cuts inside a chapter at a block boundary", () => {
    const b = epubPreviewBoundary(book, pct(30)); // 120 chars → chapter 1 + 1 block
    expect(b).toEqual({ fullChapters: 1, partial: { chapterIndex: 1, blockLimit: 1 } });
    expect(chapterAccess(b, 0)).toEqual({ kind: "full" });
    expect(chapterAccess(b, 1)).toEqual({ kind: "partial", blockLimit: 1 });
    expect(chapterAccess(b, 2)).toEqual({ kind: "locked" });
  });

  it("never goes past the target except to show at least one block", () => {
    const big = [ch(1000)];
    expect(epubPreviewBoundary(big, pct(10))).toEqual({ fullChapters: 1, partial: null });
    const two = [ch(10, 990)];
    expect(epubPreviewBoundary(two, pct(10))).toEqual({ fullChapters: 0, partial: { chapterIndex: 0, blockLimit: 1 } });
  });

  it("handles 0% and 100%", () => {
    expect(epubPreviewBoundary(book, pct(0))).toEqual({ fullChapters: 0, partial: null });
    expect(epubPreviewBoundary(book, pct(100))).toEqual({ fullChapters: 4, partial: null });
    expect(chapterAccess(epubPreviewBoundary(book, pct(0)), 0)).toEqual({ kind: "locked" });
  });
});

describe("epubPreviewBoundary — chapters & manual", () => {
  it("uses whole chapters", () => {
    expect(epubPreviewBoundary(book, { mode: "chapters", percent: 50, chapters: 3, manual: null })).toEqual({
      fullChapters: 3,
      partial: null,
    });
    expect(epubPreviewBoundary(book, { mode: "chapters", percent: 50, chapters: 99, manual: null }).fullChapters).toBe(4);
  });

  it("uses a manual chapter/block boundary", () => {
    const s = (manual: PreviewSettings["manual"]): PreviewSettings => ({ mode: "manual", percent: 50, chapters: null, manual });
    expect(epubPreviewBoundary(book, s({ chapterIndex: 2, blockIndex: 3 }))).toEqual({
      fullChapters: 2,
      partial: { chapterIndex: 2, blockLimit: 3 },
    });
    expect(epubPreviewBoundary(book, s({ chapterIndex: 1 }))).toEqual({ fullChapters: 2, partial: null });
    expect(epubPreviewBoundary(book, s({ chapterIndex: 1, blockIndex: 0 }))).toEqual({ fullChapters: 1, partial: null });
    expect(epubPreviewBoundary(book, s(null))).toEqual({ fullChapters: 0, partial: null });
  });
});

describe("pdfPreviewPages", () => {
  const outline = [
    { page: 1, depth: 0 },
    { page: 10, depth: 0 },
    { page: 12, depth: 1 },
    { page: 25, depth: 0 },
  ];
  it("uses percentages", () => {
    expect(pdfPreviewPages(200, [], pct(50))).toBe(100);
    expect(pdfPreviewPages(3, [], pct(1))).toBe(1);
    expect(pdfPreviewPages(3, [], pct(0))).toBe(0);
  });
  it("ends before the next top-level chapter", () => {
    expect(pdfPreviewPages(40, outline, { mode: "chapters", percent: 50, chapters: 2, manual: null })).toBe(24);
  });
  it("falls back to percent with no outline", () => {
    expect(pdfPreviewPages(40, [], { mode: "chapters", percent: 25, chapters: 2, manual: null })).toBe(10);
  });
  it("supports a manual page", () => {
    expect(pdfPreviewPages(40, [], { mode: "manual", percent: 50, chapters: null, manual: { page: 7 } })).toBe(7);
  });
});
