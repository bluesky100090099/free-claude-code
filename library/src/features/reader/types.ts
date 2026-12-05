import type { LocalLocator } from "./local-store";

/** Serialisable reader info, as produced on the server by `readerInfo()`. */
export type ChapterStatus = "full" | "partial" | "locked";
export type ClientReaderInfo = {
  bookId: string;
  access: { level: "full" | "preview"; reason: string };
  epub: null | {
    sharePercent: number;
    chapters: { index: number; title: string; status: ChapterStatus; href: string | null; start: number; share: number }[];
    toc: { title: string; depth: number; chapterIndex: number; status: ChapterStatus; href: string | null }[];
    previewEndHref: string | null;
  };
  pdf: null | {
    pageCount: number;
    readablePages: number;
    toc: { title: string; page: number; depth: number; locked: boolean }[];
  };
};

export type ReaderLocation = {
  locator: LocalLocator;
  /** 0..100 through the whole book. */
  percent: number;
  /** Human label, e.g. "Chapter 2: The Harbour" or "Page 4 of 21". */
  label: string;
  /** True when the reader has reached the end of what this viewer may read. */
  atBoundary: boolean;
};

export type SearchResult = { id: string; label: string; before: string; match: string; after: string; target: unknown };

/** Commands the shell sends to whichever view is mounted. */
export type ReaderController = {
  next(): void;
  prev(): void;
  goTo(locator: LocalLocator): void;
  goToHref?(href: string): void;
  search(query: string, signal: AbortSignal): Promise<SearchResult[]>;
  goToResult(result: SearchResult): void;
  focus(): void;
};
