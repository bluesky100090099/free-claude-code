/**
 * Free-preview boundaries. Pure functions over a file manifest + the book's
 * preview settings. The server uses these to decide what it is allowed to send;
 * the browser never decides.
 */

export type PreviewSettings = {
  mode: "percent" | "chapters" | "manual";
  percent: number;
  chapters: number | null;
  manual: { chapterIndex?: number; blockIndex?: number; page?: number } | null;
};

export type EpubChapterInfo = { textLength: number; blockLengths: readonly number[] };

/**
 * Chapters [0, fullChapters) are readable in full. If `partial` is set, the first
 * `blockLimit` blocks of chapter `partial.chapterIndex` are readable too.
 */
export type EpubBoundary = {
  fullChapters: number;
  partial: { chapterIndex: number; blockLimit: number } | null;
};

export type ChapterAccess = { kind: "full" } | { kind: "partial"; blockLimit: number } | { kind: "locked" };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function epubPreviewBoundary(
  chapters: readonly EpubChapterInfo[],
  settings: PreviewSettings,
): EpubBoundary {
  const n = chapters.length;
  if (n === 0) return { fullChapters: 0, partial: null };

  if (settings.mode === "chapters") {
    return { fullChapters: clamp(Math.floor(settings.chapters ?? 0), 0, n), partial: null };
  }

  if (settings.mode === "manual") {
    const ci = settings.manual?.chapterIndex;
    if (ci === undefined || !Number.isFinite(ci)) return { fullChapters: 0, partial: null };
    const chapterIndex = clamp(Math.floor(ci), 0, n - 1);
    const bi = settings.manual?.blockIndex;
    if (bi === undefined) return { fullChapters: chapterIndex + 1, partial: null };
    const blocks = chapters[chapterIndex].blockLengths.length;
    const blockLimit = clamp(Math.floor(bi), 0, blocks);
    if (blockLimit >= blocks) return { fullChapters: chapterIndex + 1, partial: null };
    if (blockLimit === 0) return { fullChapters: chapterIndex, partial: null };
    return { fullChapters: chapterIndex, partial: { chapterIndex, blockLimit } };
  }

  // percent
  const pct = clamp(settings.percent, 0, 100);
  const total = chapters.reduce((s, c) => s + c.textLength, 0);
  if (pct >= 100) return { fullChapters: n, partial: null };
  if (pct <= 0 || total === 0) return { fullChapters: 0, partial: null };

  const target = (total * pct) / 100;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    if (acc >= target) return { fullChapters: i, partial: null };
    const len = chapters[i].textLength;
    if (acc + len <= target) {
      acc += len;
      continue;
    }
    // The boundary falls inside chapter i: include whole blocks while staying ≤ target,
    // but always at least one block so a preview never ends on an empty page.
    let blockLimit = 0;
    let inChapter = 0;
    for (const bl of chapters[i].blockLengths) {
      if (acc + inChapter + bl > target && blockLimit > 0) break;
      inChapter += bl;
      blockLimit++;
      if (acc + inChapter >= target) break;
    }
    if (blockLimit >= chapters[i].blockLengths.length) return { fullChapters: i + 1, partial: null };
    return { fullChapters: i, partial: { chapterIndex: i, blockLimit } };
  }
  return { fullChapters: n, partial: null };
}

export function chapterAccess(boundary: EpubBoundary, chapterIndex: number): ChapterAccess {
  if (chapterIndex < boundary.fullChapters) return { kind: "full" };
  if (boundary.partial && boundary.partial.chapterIndex === chapterIndex) {
    return { kind: "partial", blockLimit: boundary.partial.blockLimit };
  }
  return { kind: "locked" };
}

/** Share of the book's text inside the preview, 0..100 (for "you've read X%"). */
export function epubPreviewShare(chapters: readonly EpubChapterInfo[], b: EpubBoundary): number {
  const total = chapters.reduce((s, c) => s + c.textLength, 0);
  if (total === 0) return 0;
  let inPreview = 0;
  for (let i = 0; i < b.fullChapters; i++) inPreview += chapters[i].textLength;
  if (b.partial) {
    const blocks = chapters[b.partial.chapterIndex].blockLengths;
    for (let j = 0; j < b.partial.blockLimit; j++) inPreview += blocks[j];
  }
  return Math.round((inPreview / total) * 100);
}

/** PDF previews are page ranges: pages 1..N (1-based, inclusive). 0 = no preview. */
export function pdfPreviewPages(
  pageCount: number,
  outline: readonly { page: number; depth: number }[],
  settings: PreviewSettings,
): number {
  if (pageCount <= 0) return 0;
  if (settings.mode === "manual") {
    return clamp(Math.floor(settings.manual?.page ?? 0), 0, pageCount);
  }
  if (settings.mode === "chapters") {
    const k = Math.floor(settings.chapters ?? 0);
    if (k <= 0) return 0;
    const starts = outline
      .filter((o) => o.depth === 0)
      .map((o) => o.page)
      .sort((a, b) => a - b);
    // The preview ends just before the (k+1)-th top-level chapter starts.
    if (starts.length > k) return clamp(starts[k] - 1, 1, pageCount);
    if (starts.length > 0) return pageCount;
    // No outline: fall back to the percentage setting.
  }
  const pct = clamp(settings.percent, 0, 100);
  if (pct === 0) return 0;
  return clamp(Math.round((pageCount * pct) / 100), 1, pageCount);
}
