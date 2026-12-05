"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { LocalLocator } from "./local-store";
import { FONTS, THEMES, type ReaderPrefs } from "./prefs";
import type { ClientReaderInfo, ReaderController, ReaderLocation, SearchResult } from "./types";

type Props = {
  info: ClientReaderInfo;
  prefs: ReaderPrefs;
  initial: LocalLocator | null;
  onLocation: (loc: ReaderLocation) => void;
  onError: (message: string) => void;
  onReady: () => void;
  ref: Ref<ReaderController>;
};

type Nav = import("@readium/navigator").EpubNavigator;
type Shared = typeof import("@readium/shared");

/** Arrow keys should still move inside form fields and open reader panels. */
const SUPPRESS = ["input", "select", "textarea", "[contenteditable]", "[data-reader-panel] *"];

/** Reader hrefs are relative to the manifest URL; compare them as resolved paths. */
const pathOf = (href: string, base: string) => new URL(href, base).pathname;

/**
 * EPUB rendering with the Readium navigator. The publication is the server-generated
 * manifest for this viewer: it lists only the chapters they may read, and each chapter,
 * image and stylesheet is requested (and authorised) individually.
 */
export function EpubView({ info, prefs, initial, onLocation, onError, onReady, ref }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const nav = useRef<Nav | null>(null);
  const shared = useRef<Shared | null>(null);
  const [ready, setReady] = useState(false);
  const epub = info.epub!;
  const callbacks = useRef({ onLocation, onError, onReady });
  useEffect(() => {
    callbacks.current = { onLocation, onError, onReady };
  });

  // Mount once per book.
  useEffect(() => {
    let cancelled = false;
    let instance: Nav | null = null;
    const manifestUrl = new URL(`/api/read/${info.bookId}/epub/manifest.json`, window.location.origin).href;
    (async () => {
      try {
        const [sharedMod, { EpubNavigator }] = await Promise.all([import("@readium/shared"), import("@readium/navigator")]);
        shared.current = sharedMod;
        const { Manifest, Publication, HttpFetcher, Locator, LocatorLocations } = sharedMod;
        const res = await fetch(manifestUrl, { credentials: "same-origin" });
        if (!res.ok) throw new Error(`The book couldn’t be opened (${res.status}).`);
        const manifest = Manifest.deserialize(await res.json());
        if (!manifest) throw new Error("The book’s manifest is invalid.");
        manifest.setSelfLink(manifestUrl);
        const publication = new Publication({ manifest, fetcher: new HttpFetcher(undefined, manifestUrl) });
        const positions = await publication.positionsFromManifest();
        if (cancelled || !container.current) return;

        let initialLocator: InstanceType<typeof Locator> | undefined;
        if (initial?.format === "epub") {
          const ch = epub.chapters[initial.chapterIndex];
          if (ch?.href) {
            initialLocator = new Locator({ href: ch.href, type: "application/xhtml+xml", locations: new LocatorLocations({ progression: initial.progress }) });
          }
        }

        instance = new EpubNavigator(
          container.current,
          publication,
          {
            frameLoaded: () => {},
            positionChanged: (locator) => callbacks.current.onLocation(toLocation(locator)),
            timelineItemChanged: () => {},
            tap: () => false,
            click: () => false,
            zoom: () => {},
            miscPointer: () => {},
            scroll: () => {},
            customEvent: () => {},
            handleLocator: (locator) => {
              // External links open in a new tab; never navigate the reader away.
              const href = locator.href;
              if (/^https?:/i.test(href) && new URL(href).origin !== window.location.origin) {
                window.open(href, "_blank", "noopener,noreferrer");
                return true;
              }
              return false;
            },
            textSelected: () => {},
            contentProtection: () => {},
            contextMenu: () => {},
            peripheral: (data) => {
              if (data.type === "ll-next") instance?.goRight(false, () => {});
              if (data.type === "ll-prev") instance?.goLeft(false, () => {});
            },
          },
          positions,
          initialLocator,
          {
            preferences: toPreferences(prefs),
            defaults: {},
            keyboardPeripherals: [
              { type: "ll-next", keyCombos: [{ keyCode: 39, suppressOnInteractiveElement: SUPPRESS }, { keyCode: 34, suppressOnInteractiveElement: SUPPRESS }] },
              { type: "ll-prev", keyCombos: [{ keyCode: 37, suppressOnInteractiveElement: SUPPRESS }, { keyCode: 33, suppressOnInteractiveElement: SUPPRESS }] },
            ],
          },
        );
        await instance.load();
        if (cancelled) {
          await instance.destroy();
          return;
        }
        nav.current = instance;
        setReady(true);
        callbacks.current.onReady();
        if (instance.currentLocator) callbacks.current.onLocation(toLocation(instance.currentLocator));
      } catch (e) {
        if (!cancelled) callbacks.current.onError(e instanceof Error ? e.message : "The book couldn’t be opened.");
      }
    })();

    function toLocation(locator: import("@readium/shared").Locator): ReaderLocation {
      const p = pathOf(locator.href, manifestUrl);
      if (epub.previewEndHref && p === pathOf(epub.previewEndHref, manifestUrl)) {
        const last = [...epub.chapters].reverse().find((c) => c.status !== "locked");
        return {
          locator: { format: "epub", chapterIndex: last?.index ?? 0, progress: 1 },
          percent: epub.sharePercent,
          label: "End of the free preview",
          atBoundary: true,
        };
      }
      const ch = epub.chapters.find((c) => c.href && pathOf(c.href, manifestUrl) === p);
      const progression = locator.locations?.progression ?? 0;
      if (!ch) return { locator: { format: "epub", chapterIndex: 0, progress: 0 }, percent: 0, label: locator.title ?? "", atBoundary: false };
      // Inside a partial chapter, progression covers only the readable part of it.
      const readableShare = ch.status === "partial" ? partialShare(ch) : ch.share;
      return {
        locator: { format: "epub", chapterIndex: ch.index, progress: progression },
        percent: Math.min(100, (ch.start + readableShare * progression) * 100),
        label: ch.title,
        atBoundary: false,
      };
    }

    function partialShare(ch: { share: number }) {
      const before = epub.chapters.filter((c) => c.status === "full").reduce((s, c) => s + c.share, 0);
      return Math.max(0, epub.sharePercent / 100 - before) || ch.share;
    }

    return () => {
      cancelled = true;
      nav.current = null;
      void instance?.destroy();
    };
    // Mount once per book; preference changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.bookId]);

  // Apply preference changes to the live navigator.
  useEffect(() => {
    const n = nav.current;
    if (!n || !ready) return;
    void import("@readium/navigator").then(({ EpubPreferences }) => n.submitPreferences(new EpubPreferences(toPreferences(prefs))));
  }, [prefs, ready]);

  useImperativeHandle(
    ref,
    (): ReaderController => ({
      next: () => nav.current?.goRight(false, () => {}),
      prev: () => nav.current?.goLeft(false, () => {}),
      goTo: (l) => {
        if (l.format !== "epub" || !shared.current) return;
        const ch = epub.chapters[l.chapterIndex];
        if (!ch?.href) return;
        const { Locator, LocatorLocations } = shared.current;
        nav.current?.go(new Locator({ href: ch.href, type: "application/xhtml+xml", locations: new LocatorLocations({ progression: l.progress }) }), false, () => {});
      },
      goToHref: (href) => {
        if (!shared.current) return;
        const { Link } = shared.current;
        const link = new Link({ href, type: "application/xhtml+xml" });
        nav.current?.goLink(link, false, () => {});
      },
      async search(query, signal) {
        const res = await fetch(`/api/read/${info.bookId}/epub/search?q=${encodeURIComponent(query)}`, { signal, credentials: "same-origin" });
        if (!res.ok) return [];
        const data = (await res.json()) as { hits: { chapterIndex: number; chapterTitle: string; progression: number; before: string; match: string; after: string }[] };
        return data.hits.map((h, i): SearchResult => ({
          id: `${h.chapterIndex}-${i}`,
          label: h.chapterTitle,
          before: h.before,
          match: h.match,
          after: h.after,
          target: { format: "epub", chapterIndex: h.chapterIndex, progress: h.progression } satisfies LocalLocator,
        }));
      },
      goToResult(r) {
        this.goTo(r.target as LocalLocator);
      },
      focus: () => container.current?.querySelector("iframe")?.focus(),
    }),
    [epub.chapters, info.bookId],
  );

  return <div ref={container} className="ll-epub-container h-full w-full" data-testid="epub-container" />;
}

function toPreferences(p: ReaderPrefs) {
  const t = THEMES[p.theme];
  return {
    backgroundColor: t.background,
    textColor: t.text,
    linkColor: p.theme === "night" ? "#e8b36a" : "#7a4a12",
    fontSize: p.fontSize,
    lineHeight: p.lineHeight,
    fontFamily: FONTS[p.font].family,
    scroll: p.layout === "scrolled",
    columnCount: 1,
    pageGutter: 24,
  };
}
