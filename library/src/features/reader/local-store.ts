/**
 * Reading state kept in this browser for visitors without an account (and as an offline
 * cache for signed-in readers once accounts exist). Never trusted by the server.
 */
export type LocalLocator = { format: "epub"; chapterIndex: number; progress: number } | { format: "pdf"; page: number };
export type LocalProgress = { locator: LocalLocator; percent: number; updatedAt: string };
export type LocalBookmark = { id: string; locator: LocalLocator; label: string; createdAt: string };

const PROGRESS = (bookId: string, format: string) => `ll.reader.progress.v1:${bookId}:${format}`;
const BOOKMARKS = (bookId: string, format: string) => `ll.reader.bookmarks.v1:${bookId}:${format}`;

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or disabled: reading still works, position just isn't remembered */
  }
}

export const localProgress = {
  get: (bookId: string, format: "epub" | "pdf") => read<LocalProgress>(PROGRESS(bookId, format)),
  set: (bookId: string, format: "epub" | "pdf", p: Omit<LocalProgress, "updatedAt">) =>
    write(PROGRESS(bookId, format), { ...p, updatedAt: new Date().toISOString() }),
  /** Most recent progress across formats. */
  latest(bookId: string): (LocalProgress & { format: "epub" | "pdf" }) | null {
    const all = (["epub", "pdf"] as const)
      .map((f) => {
        const p = read<LocalProgress>(PROGRESS(bookId, f));
        return p ? { ...p, format: f } : null;
      })
      .filter((p): p is LocalProgress & { format: "epub" | "pdf" } => p !== null);
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
  },
};

export const localBookmarks = {
  list: (bookId: string, format: "epub" | "pdf") => read<LocalBookmark[]>(BOOKMARKS(bookId, format)) ?? [],
  save: (bookId: string, format: "epub" | "pdf", list: LocalBookmark[]) => write(BOOKMARKS(bookId, format), list.slice(0, 500)),
};
