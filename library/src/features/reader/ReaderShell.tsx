"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useAmbience } from "@/features/audio/AudioProvider";
import { useSeason } from "@/features/seasons/SeasonProvider";
import { addAccountBookmark, deleteAccountBookmark, putProgress, type AccountReading } from "./account-sync";
import { EpubView } from "./EpubView";
import { localBookmarks, localProgress, type LocalBookmark, type LocalLocator } from "./local-store";
import { PdfView } from "./PdfView";
import { FONTS, THEMES, useReaderPrefs, type ReaderFont, type ReaderTheme } from "./prefs";
import type { ClientReaderInfo, ReaderController, ReaderLocation, SearchResult } from "./types";
import "./reader.css";

export type ReaderBook = {
  id: string;
  slug: string;
  title: string;
  authors: string;
  purchasable: boolean;
  price: string;
  subscriptionEligible: boolean;
  plan: string | null;
  /** closed: no checkout yet; test: local sandbox; live: a real provider (Stage 8). */
  checkout: "closed" | "test" | "live";
};

type Panel = "contents" | "search" | "bookmarks" | "display" | null;

export function ReaderShell({ book, info, format, account }: { book: ReaderBook; info: ClientReaderInfo; format: "epub" | "pdf"; account: AccountReading | null }) {
  const [prefs, setPrefs] = useReaderPrefs();
  const theme = THEMES[prefs.theme];
  const controller = useRef<ReaderController>(null);
  const [location, setLocation] = useState<ReaderLocation | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<Panel>(null);
  const [boundaryDismissed, setBoundaryDismissed] = useState(false);
  // The shell is keyed by book and format, so these initialisers run once per book.
  // Signed in: bookmarks live in the account. Otherwise: in this browser only.
  const [bookmarks, setBookmarks] = useState<LocalBookmark[]>(() => account?.bookmarks ?? (typeof window === "undefined" ? [] : localBookmarks.list(book.id, format)));
  const [announcement, setAnnouncement] = useState("");
  // Start from the most recent position: this browser's or the account's (other devices).
  const [initial] = useState<LocalLocator | null>(() => {
    const local = typeof window === "undefined" ? null : localProgress.get(book.id, format);
    const remote = account?.progress?.locator.format === format ? account.progress : null;
    if (local && remote) return (remote.updatedAt > local.updatedAt ? remote : local).locator;
    return (remote ?? local)?.locator ?? null;
  });
  const triggers = useRef<Partial<Record<Exclude<Panel, null>, HTMLButtonElement | null>>>({});
  const isPreview = info.access.level !== "full";

  // Environment: pause automatic season changes and lower ambience while reading.
  const { setReading } = useSeason();
  const audio = useAmbience();
  const { setReaderOpen, playPageTurn } = audio;
  useEffect(() => {
    setReading(true);
    setReaderOpen(true);
    return () => {
      setReading(false);
      setReaderOpen(false);
    };
  }, [setReading, setReaderOpen]);

  // Debounced save of the reading position to the account; flushed when the page is hidden.
  const pendingSave = useRef<{ locator: LocalLocator; percent: number } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushSave = useCallback(
    (keepalive = false) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const p = pendingSave.current;
      pendingSave.current = null;
      if (p && account) void putProgress(book.id, p.locator, p.percent, keepalive);
    },
    [account, book.id],
  );
  useEffect(() => {
    if (!account) return;
    const onHide = () => flushSave(true);
    const onVisibility = () => document.visibilityState === "hidden" && flushSave(true);
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      flushSave(true);
    };
  }, [account, flushSave]);

  const lastKey = useRef("");
  const onLocation = useCallback(
    (loc: ReaderLocation) => {
      setLocation(loc);
      const key = JSON.stringify(loc.locator);
      if (lastKey.current && lastKey.current !== key) playPageTurn();
      lastKey.current = key;
      localProgress.set(book.id, format, { locator: loc.locator, percent: loc.percent });
      if (account) {
        pendingSave.current = { locator: roundLocator(loc.locator), percent: loc.percent };
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => flushSave(), 1500);
      }
      if (!loc.atBoundary) setBoundaryDismissed(false);
    },
    [book.id, format, playPageTurn, account, flushSave],
  );

  const closePanel = useCallback(() => {
    setPanel((p) => {
      if (p) triggers.current[p]?.focus();
      return null;
    });
  }, []);

  // Keyboard: Escape closes panels; PDF paging (Readium handles EPUB keys itself, including inside the page).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && panel) {
        e.preventDefault();
        closePanel();
        return;
      }
      if (format !== "pdf" || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, select, textarea, [contenteditable], [data-reader-panel]")) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        controller.current?.next();
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        controller.current?.prev();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [format, panel, closePanel]);

  const toggle = (p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p));

  const currentBookmark = location ? bookmarks.find((b) => sameLocator(b.locator, roundLocator(location.locator))) : undefined;
  const removeBookmark = async (id: string) => {
    if (account && !(await deleteAccountBookmark(book.id, id))) {
      setAnnouncement("Couldn’t remove the bookmark. Check your connection and try again.");
      return;
    }
    setBookmarks((list) => {
      const next = list.filter((b) => b.id !== id);
      if (!account) localBookmarks.save(book.id, format, next);
      return next;
    });
    setAnnouncement("Bookmark removed.");
  };
  const toggleBookmark = async () => {
    if (!location) return;
    if (currentBookmark) return removeBookmark(currentBookmark.id);
    const locator = roundLocator(location.locator);
    let added: LocalBookmark | null;
    if (account) {
      added = await addAccountBookmark(book.id, locator, location.label);
      if (!added) {
        setAnnouncement("Couldn’t save the bookmark. Check your connection and try again.");
        return;
      }
    } else {
      added = { id: crypto.randomUUID(), locator, label: location.label, createdAt: new Date().toISOString() };
    }
    setBookmarks((list) => {
      const next = [added, ...list];
      if (!account) localBookmarks.save(book.id, format, next);
      return next;
    });
    setAnnouncement("Bookmark added.");
  };

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  const showBoundary = isPreview && location?.atBoundary && !boundaryDismissed;
  const pct = Math.round(location?.percent ?? 0);

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col"
      style={{ background: theme.background, color: theme.chromeText, ["--reader-chrome" as string]: theme.chrome, ["--reader-line" as string]: theme.line, ["--reader-muted" as string]: theme.muted }}
      data-theme={prefs.theme}
    >
      <header className="flex h-14 shrink-0 items-center gap-1 border-b px-2 sm:gap-2 sm:px-4" style={{ background: theme.chrome, borderColor: theme.line }}>
        <Link href={`/books/${book.slug}`} className="reader-btn" aria-label={`Back to ${book.title}`}>
          <Icon d="M15 18l-6-6 6-6" />
          <span className="hidden md:inline">Book details</span>
        </Link>
        <div className="min-w-0 flex-1 px-2 text-center max-[479px]:sr-only">
          <h1 className="truncate font-display text-lg leading-tight">{book.title}</h1>
          <p className="truncate text-xs" style={{ color: theme.muted }}>
            {book.authors}
            {isPreview ? " · Free preview" : ""}
          </p>
        </div>
        <nav aria-label="Reader tools" className="ml-auto flex items-center gap-0.5 sm:gap-1">
          <ToolButton label="Contents" active={panel === "contents"} onClick={() => toggle("contents")} refCb={(el) => (triggers.current.contents = el)} icon="M4 6h16M4 12h16M4 18h10" />
          <ToolButton label="Search" active={panel === "search"} onClick={() => toggle("search")} refCb={(el) => (triggers.current.search = el)} icon="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />
          <ToolButton label="Bookmarks" active={panel === "bookmarks"} onClick={() => toggle("bookmarks")} refCb={(el) => (triggers.current.bookmarks = el)} icon="M4 4h9v15l-4.5-3L4 19zM16 6h5M16 10h5M16 14h5" />
          <ToolButton label="Display settings" active={panel === "display"} onClick={() => toggle("display")} refCb={(el) => (triggers.current.display = el)} icon="M4 19l5-14h1l5 14M6 14h7M16 19l3-8 3 8M17 16h4" />
          <button type="button" className="reader-btn" onClick={() => void toggleBookmark()} aria-pressed={!!currentBookmark} disabled={!location} aria-label={currentBookmark ? "Remove bookmark from this page" : "Bookmark this page"} title={currentBookmark ? "Remove bookmark" : "Bookmark this page"}>
            <Icon d="M6 4h12v16l-6-4-6 4z" fill={currentBookmark ? "currentColor" : "none"} />
          </button>
          <button type="button" className="reader-btn hidden sm:inline-flex" onClick={fullscreen} aria-label="Toggle full screen" title="Full screen">
            <Icon d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
          </button>
          {audio.supported ? (
            <button
              type="button"
              className="reader-btn"
              onClick={() => (audio.prefs.enabled ? audio.toggleMute() : void audio.enable())}
              aria-pressed={audio.prefs.enabled && !audio.prefs.muted}
              aria-label={!audio.prefs.enabled ? "Turn on ambient sound" : audio.prefs.muted ? "Unmute sound" : "Mute sound"}
              title={!audio.prefs.enabled ? "Ambient sound" : audio.prefs.muted ? "Unmute" : "Mute"}
            >
              <Icon d={audio.prefs.enabled && !audio.prefs.muted ? "M4 9v6h4l5 4V5L8 9H4zM16 9.5a3.5 3.5 0 0 1 0 5" : "M4 9v6h4l5 4V5L8 9H4zM17 9l5 6M22 9l-5 6"} />
            </button>
          ) : null}
        </nav>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <main id="main" className="relative min-w-0 flex-1" aria-label={`${book.title}, reading area`}>
          {status === "loading" ? (
            <p className="absolute inset-0 grid place-items-center text-sm" style={{ color: theme.muted }} role="status">
              Opening the book…
            </p>
          ) : null}
          {status === "error" ? (
            <div className="absolute inset-0 grid place-items-center p-6 text-center" role="alert">
              <div>
                <p className="font-display text-2xl">{error}</p>
                <Link href={`/books/${book.slug}`} className="btn btn-secondary mt-4">
                  Back to the book
                </Link>
              </div>
            </div>
          ) : null}
          {format === "epub" ? (
            <EpubView ref={controller} info={info} prefs={prefs} initial={initial} onLocation={onLocation} onReady={() => setStatus("ready")} onError={(m) => (setError(m), setStatus("error"))} />
          ) : (
            <PdfView ref={controller} info={info} prefs={prefs} initial={initial} onLocation={onLocation} onReady={() => setStatus("ready")} onError={(m) => (setError(m), setStatus("error"))} />
          )}
        </main>

        {panel ? (
          <ReaderPanel title={PANEL_TITLES[panel]} onClose={closePanel} theme={theme}>
            {panel === "contents" ? (
              <Contents info={info} format={format} location={location} controller={controller} onDone={closePanel} book={book} />
            ) : panel === "search" ? (
              <Search controller={controller} isPreview={isPreview} onDone={closePanel} />
            ) : panel === "bookmarks" ? (
              <Bookmarks
                list={bookmarks}
                onGo={(b) => {
                  controller.current?.goTo(b.locator);
                  closePanel();
                }}
                onDelete={(id) => void removeBookmark(id)}
                synced={Boolean(account)}
              />
            ) : (
              <Display format={format} prefs={prefs} setPrefs={setPrefs} />
            )}
          </ReaderPanel>
        ) : null}
      </div>

      {showBoundary ? <BoundaryPanel book={book} info={info} format={format} onDismiss={() => setBoundaryDismissed(true)} /> : null}

      <footer className="flex h-14 shrink-0 items-center gap-3 border-t px-2 sm:px-4" style={{ background: theme.chrome, borderColor: theme.line }}>
        <button type="button" className="reader-btn" onClick={() => controller.current?.prev()} aria-label="Previous page" disabled={status !== "ready"}>
          <Icon d="M15 18l-6-6 6-6" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3 text-xs" style={{ color: theme.muted }}>
            <span className="truncate" data-testid="reader-location">
              {location?.label ?? ""}
            </span>
            <span className="shrink-0 tabular-nums">{location ? `${pct}%` : ""}</span>
          </div>
          <div className="relative mt-1 h-1.5 overflow-hidden rounded-full" style={{ background: theme.line }} role="progressbar" aria-label="Progress through the book" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            {isPreview && info.epub && format === "epub" ? (
              <div className="absolute inset-y-0 left-0 opacity-40" style={{ width: `${info.epub.sharePercent}%`, background: theme.muted }} title="Free preview" />
            ) : null}
            {isPreview && info.pdf && format === "pdf" ? (
              <div className="absolute inset-y-0 left-0 opacity-40" style={{ width: `${(info.pdf.readablePages / info.pdf.pageCount) * 100}%`, background: theme.muted }} />
            ) : null}
            <div className="absolute inset-y-0 left-0 rounded-full bg-moss" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <button type="button" className="reader-btn" onClick={() => controller.current?.next()} aria-label="Next page" disabled={status !== "ready"}>
          <Icon d="M9 18l6-6-6-6" />
        </button>
      </footer>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <p className="sr-only" aria-live="polite">
        {showBoundary ? "You have reached the end of the free preview." : ""}
      </p>
    </div>
  );
}

const PANEL_TITLES = { contents: "Contents", search: "Search in this book", bookmarks: "Bookmarks", display: "Display" } as const;

/** Compare positions by value (stored bookmarks may come back with keys in another order). */
function sameLocator(a: LocalLocator, b: LocalLocator): boolean {
  if (a.format === "pdf" || b.format === "pdf") return a.format === b.format && a.format === "pdf" && b.format === "pdf" && a.page === b.page;
  return a.chapterIndex === b.chapterIndex && Math.abs(a.progress - b.progress) < 0.0005;
}

function roundLocator(l: LocalLocator): LocalLocator {
  return l.format === "epub" ? { ...l, progress: Math.round(l.progress * 1000) / 1000 } : l;
}

function Icon({ d, fill = "none" }: { d: string; fill?: string }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill={fill} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

function ToolButton({ label, active, onClick, icon, refCb }: { label: string; active: boolean; onClick: () => void; icon: string; refCb: (el: HTMLButtonElement | null) => void }) {
  return (
    <button ref={refCb} type="button" className="reader-btn" onClick={onClick} aria-expanded={active} aria-label={label} title={label}>
      <Icon d={icon} />
    </button>
  );
}

function ReaderPanel({ title, onClose, theme, children }: { title: string; onClose: () => void; theme: (typeof THEMES)[ReaderTheme]; children: ReactNode }) {
  const id = useId();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[data-autofocus], input, button:not([data-close])")?.focus();
  }, [title]);
  return (
    <aside
      ref={ref}
      data-reader-panel
      aria-labelledby={id}
      className="absolute inset-y-0 right-0 z-10 flex w-full max-w-sm flex-col border-l shadow-2xl"
      style={{ background: theme.chrome, borderColor: theme.line, color: theme.chromeText }}
    >
      <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: theme.line }}>
        <h2 id={id} className="font-display text-xl">
          {title}
        </h2>
        <button type="button" data-close className="reader-btn" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}>
          <Icon d="M6 6l12 12M18 6L6 18" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </aside>
  );
}

function Contents({ info, format, location, controller, onDone, book }: { info: ClientReaderInfo; format: "epub" | "pdf"; location: ReaderLocation | null; controller: React.RefObject<ReaderController | null>; onDone: () => void; book: ReaderBook }) {
  if (format === "epub" && info.epub) {
    const current = location?.locator.format === "epub" ? location.locator.chapterIndex : -1;
    return (
      <ol className="space-y-0.5" data-testid="toc">
        {info.epub.toc.map((t, i) => (
          <li key={i} style={{ paddingLeft: `${t.depth * 1}rem` }}>
            {t.href ? (
              <button
                type="button"
                className="reader-row"
                aria-current={t.chapterIndex === current && t.depth === 0 ? "true" : undefined}
                onClick={() => {
                  controller.current?.goToHref?.(t.href!);
                  onDone();
                }}
              >
                <span>{t.title}</span>
                {t.status === "partial" && t.depth === 0 ? <span className="reader-tag">Preview ends in this chapter</span> : null}
              </button>
            ) : (
              <span className="reader-row cursor-default opacity-70" aria-disabled="true">
                <span>{t.title}</span>
                <span className="reader-tag" aria-label="Locked: not in the free preview">
                  <Icon d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" /> Locked
                </span>
              </span>
            )}
          </li>
        ))}
        {info.access.level !== "full" ? (
          <li className="pt-4 text-sm" style={{ color: "var(--reader-muted)" }}>
            Locked chapters open with a purchase{book.subscriptionEligible ? " or a membership" : ""}.{" "}
            <Link href={`/books/${book.slug}`} className="underline">
              See options
            </Link>
          </li>
        ) : null}
      </ol>
    );
  }
  if (info.pdf) {
    const toc = info.pdf.toc.length ? info.pdf.toc : [{ title: "Beginning", page: 1, depth: 0, locked: false }];
    return (
      <ol className="space-y-0.5" data-testid="toc">
        {toc.map((t, i) => (
          <li key={i} style={{ paddingLeft: `${t.depth}rem` }}>
            {t.locked ? (
              <span className="reader-row cursor-default opacity-70" aria-disabled="true">
                <span>{t.title}</span>
                <span className="reader-tag">Locked · p. {t.page}</span>
              </span>
            ) : (
              <button
                type="button"
                className="reader-row"
                onClick={() => {
                  controller.current?.goTo({ format: "pdf", page: t.page });
                  onDone();
                }}
              >
                <span>{t.title}</span>
                <span className="reader-tag">p. {t.page}</span>
              </button>
            )}
          </li>
        ))}
      </ol>
    );
  }
  return null;
}

function Search({ controller, isPreview, onDone }: { controller: React.RefObject<ReaderController | null>; isPreview: boolean; onDone: () => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    if (q.trim().length < 2) return;
    abort.current?.abort();
    abort.current = new AbortController();
    setBusy(true);
    try {
      setResults((await controller.current?.search(q.trim(), abort.current.signal)) ?? []);
    } catch {
      setResults([]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <form onSubmit={run} role="search" className="flex gap-2">
        <label className="sr-only" htmlFor="reader-search">
          Search text
        </label>
        <input id="reader-search" type="search" minLength={2} maxLength={100} value={q} onChange={(e) => setQ(e.target.value)} className="field h-10 min-h-0" placeholder="Find a word or phrase" />
        <button type="submit" className="btn btn-primary h-10 min-h-0 px-4" disabled={busy}>
          Find
        </button>
      </form>
      {isPreview ? <p className="mt-2 text-xs" style={{ color: "var(--reader-muted)" }}>Searches the free preview only.</p> : null}
      <div aria-live="polite" className="mt-4">
        {busy ? <p className="text-sm">Searching…</p> : null}
        {results && !busy ? (
          <>
            <p className="text-sm" data-testid="search-count">
              {results.length === 0 ? "No matches." : `${results.length}${results.length >= 50 ? "+" : ""} ${results.length === 1 ? "match" : "matches"}`}
            </p>
            <ul className="mt-2 space-y-1">
              {results.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="reader-row block text-left"
                    onClick={() => {
                      controller.current?.goToResult(r);
                      onDone();
                    }}
                  >
                    <span className="block text-xs font-semibold">{r.label}</span>
                    <span className="block text-sm">
                      …{r.before}
                      <mark className="rounded bg-brass-bright/50 px-0.5 text-inherit">{r.match}</mark>
                      {r.after}…
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </div>
  );
}

function Bookmarks({ list, onGo, onDelete, synced }: { list: LocalBookmark[]; onGo: (b: LocalBookmark) => void; onDelete: (id: string) => void; synced: boolean }) {
  if (list.length === 0) {
    return <p className="text-sm">No bookmarks yet. Use the bookmark button in the toolbar to save your place.</p>;
  }
  return (
    <>
      <ul className="space-y-1">
        {list.map((b) => (
          <li key={b.id} className="flex items-center gap-1">
            <button type="button" className="reader-row flex-1 text-left" onClick={() => onGo(b)}>
              <span className="block">{b.label || "Bookmark"}</span>
              <span className="block text-xs" style={{ color: "var(--reader-muted)" }}>
                {b.locator.format === "pdf" ? `Page ${b.locator.page}` : `${Math.round(b.locator.progress * 100)}% into the chapter`} · {new Date(b.createdAt).toLocaleDateString()}
              </span>
            </button>
            <button type="button" className="reader-btn" onClick={() => onDelete(b.id)} aria-label={`Delete bookmark: ${b.label || "Bookmark"}`}>
              <Icon d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs" style={{ color: "var(--reader-muted)" }}>
        {synced ? "Bookmarks are saved to your account and appear on all your devices." : "Bookmarks are saved in this browser. Sign in to keep them on all your devices."}
      </p>
    </>
  );
}

function Display({ format, prefs, setPrefs }: { format: "epub" | "pdf"; prefs: ReturnType<typeof useReaderPrefs>[0]; setPrefs: ReturnType<typeof useReaderPrefs>[1] }) {
  const name = useId();
  return (
    <div className="space-y-6 text-sm">
      <fieldset>
        <legend className="font-semibold">Theme</legend>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {(Object.keys(THEMES) as ReaderTheme[]).map((t) => (
            <label key={t} className="reader-choice" style={{ background: THEMES[t].background, color: THEMES[t].text }} data-checked={prefs.theme === t}>
              <input type="radio" name={`${name}-theme`} className="sr-only" checked={prefs.theme === t} onChange={() => setPrefs({ theme: t })} />
              {THEMES[t].label}
            </label>
          ))}
        </div>
      </fieldset>

      {format === "epub" ? (
        <>
          <div>
            <p className="font-semibold" id={`${name}-size`}>
              Text size
            </p>
            <div className="mt-2 flex items-center gap-2" role="group" aria-labelledby={`${name}-size`}>
              <button type="button" className="reader-btn border" style={{ borderColor: "var(--reader-line)" }} onClick={() => setPrefs({ fontSize: Math.max(0.75, +(prefs.fontSize - 0.1).toFixed(2)) })} aria-label="Smaller text" disabled={prefs.fontSize <= 0.75}>
                A−
              </button>
              <output className="w-14 text-center tabular-nums" aria-live="polite">
                {Math.round(prefs.fontSize * 100)}%
              </output>
              <button type="button" className="reader-btn border" style={{ borderColor: "var(--reader-line)" }} onClick={() => setPrefs({ fontSize: Math.min(2, +(prefs.fontSize + 0.1).toFixed(2)) })} aria-label="Larger text" disabled={prefs.fontSize >= 2}>
                A+
              </button>
            </div>
          </div>
          <div>
            <label htmlFor={`${name}-font`} className="font-semibold">
              Typeface
            </label>
            <select id={`${name}-font`} className="field mt-2 h-10 min-h-0 py-1" value={prefs.font} onChange={(e) => setPrefs({ font: e.target.value as ReaderFont })}>
              {(Object.keys(FONTS) as ReaderFont[]).map((f) => (
                <option key={f} value={f}>
                  {FONTS[f].label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${name}-lh`} className="font-semibold">
              Line spacing
            </label>
            <select id={`${name}-lh`} className="field mt-2 h-10 min-h-0 py-1" value={String(prefs.lineHeight)} onChange={(e) => setPrefs({ lineHeight: Number(e.target.value) })}>
              <option value="1.3">Compact</option>
              <option value="1.5">Normal</option>
              <option value="1.75">Relaxed</option>
              <option value="2">Loose</option>
            </select>
          </div>
          <fieldset>
            <legend className="font-semibold">Layout</legend>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {(["paginated", "scrolled"] as const).map((l) => (
                <label key={l} className="reader-choice" data-checked={prefs.layout === l}>
                  <input type="radio" name={`${name}-layout`} className="sr-only" checked={prefs.layout === l} onChange={() => setPrefs({ layout: l })} />
                  {l === "paginated" ? "Pages" : "Scrolling"}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      ) : (
        <div>
          <p className="font-semibold" id={`${name}-zoom`}>
            Zoom
          </p>
          <div className="mt-2 flex items-center gap-2" role="group" aria-labelledby={`${name}-zoom`}>
            <button type="button" className="reader-btn border" style={{ borderColor: "var(--reader-line)" }} onClick={() => setPrefs({ pdfZoom: Math.max(0.5, +(prefs.pdfZoom - 0.25).toFixed(2)) })} aria-label="Zoom out" disabled={prefs.pdfZoom <= 0.5}>
              −
            </button>
            <output className="w-20 text-center tabular-nums">{prefs.pdfZoom === 1 ? "Fit page" : `${Math.round(prefs.pdfZoom * 100)}%`}</output>
            <button type="button" className="reader-btn border" style={{ borderColor: "var(--reader-line)" }} onClick={() => setPrefs({ pdfZoom: Math.min(3, +(prefs.pdfZoom + 0.25).toFixed(2)) })} aria-label="Zoom in" disabled={prefs.pdfZoom >= 3}>
              +
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function BoundaryPanel({ book, info, format, onDismiss }: { book: ReaderBook; info: ClientReaderInfo; format: "epub" | "pdf"; onDismiss: () => void }) {
  const id = useId();
  const share = format === "epub" ? (info.epub?.sharePercent ?? 0) : Math.round(((info.pdf?.readablePages ?? 0) / (info.pdf?.pageCount || 1)) * 100);
  const locked = info.epub?.chapters.filter((c) => c.status === "locked").length ?? 0;
  const partial = info.epub?.chapters.find((c) => c.status === "partial");
  const remaining =
    format === "epub"
      ? [partial ? `the rest of “${partial.title}”` : null, locked ? `${locked} more ${locked === 1 ? "chapter" : "chapters"}` : null].filter(Boolean).join(" and ")
      : `pages ${(info.pdf?.readablePages ?? 0) + 1}–${info.pdf?.pageCount}`;
  return (
    <section aria-labelledby={id} className="border-t bg-walnut px-4 py-5 text-paper sm:px-6" data-testid="preview-boundary">
      <div className="mx-auto flex max-w-4xl flex-col gap-4 md:flex-row md:items-center">
        <div className="flex-1">
          <h2 id={id} className="font-display text-2xl">
            You’ve reached the end of the free preview
          </h2>
          <p className="mt-1 text-sm text-paper/85">
            You’ve read about {share}% of {book.title}. Still to come: {remaining}.
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {book.purchasable ? (
              <li>
                Buy to keep: <strong>{book.price}</strong>
              </li>
            ) : null}
            {book.subscriptionEligible && book.plan ? (
              <li>
                Or read it with <strong>{book.plan}</strong>
              </li>
            ) : null}
          </ul>
          <p className="mt-2 text-xs text-paper/75" role="status">
            {book.checkout === "closed"
              ? "Checkout isn’t open yet: payments are still being set up."
              : book.checkout === "test"
                ? "Buy or join from the book page (test checkout: no real payment)."
                : "Buy or join from the book page."}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Link href={`/books/${book.slug}`} className="btn btn-primary">
            {book.checkout === "closed" ? "Book details" : "Unlock the full book"}
          </Link>
          <button type="button" className="btn btn-ghost-light" onClick={onDismiss}>
            Keep browsing the preview
          </button>
        </div>
      </div>
    </section>
  );
}
