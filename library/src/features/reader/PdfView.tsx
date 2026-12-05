"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { LocalLocator } from "./local-store";
import type { ReaderPrefs } from "./prefs";
import type { ClientReaderInfo, ReaderController, ReaderLocation, SearchResult } from "./types";

type PdfDoc = import("pdfjs-dist").PDFDocumentProxy;

type Props = {
  info: ClientReaderInfo;
  prefs: ReaderPrefs;
  initial: LocalLocator | null;
  onLocation: (loc: ReaderLocation) => void;
  onError: (message: string) => void;
  onReady: () => void;
  ref: Ref<ReaderController>;
};

/**
 * PDF rendering with PDF.js: one page at a time on a canvas, with a selectable text layer.
 * Viewers without full access are served a separate preview PDF that physically contains
 * only the preview pages, so later pages cannot be rendered here at all.
 */
export function PdfView({ info, prefs, initial, onLocation, onError, onReady, ref }: Props) {
  const pdf = info.pdf!;
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [page, setPage] = useState(() => (initial?.format === "pdf" ? Math.max(1, initial.page) : 1));
  const [size, setSize] = useState({ width: 0, height: 0 });
  const width = size.width;
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textLayer = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onLocation, onError, onReady });
  useEffect(() => {
    callbacks.current = { onLocation, onError, onReady };
  });

  // Load the document this viewer is allowed to have.
  useEffect(() => {
    let cancelled = false;
    let task: import("pdfjs-dist").PDFDocumentLoadingTask | null = null;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        task = pdfjs.getDocument({ url: `/api/read/${info.bookId}/pdf`, withCredentials: true, enableXfa: false });
        const loaded = await task.promise;
        if (cancelled) return;
        setDoc(loaded);
        callbacks.current.onReady();
      } catch (e) {
        if (!cancelled) callbacks.current.onError(e instanceof Error && /404|403/.test(e.message) ? "This PDF isn’t available to you." : "The PDF couldn’t be opened.");
      }
    })();
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [info.bookId]);

  // Track available width for fit-to-width rendering.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setSize({ width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pageCount = doc?.numPages ?? pdf.readablePages;
  const current = Math.min(Math.max(1, page), Math.max(1, pageCount));
  const isPreview = info.access.level !== "full";

  // Render the current page.
  useEffect(() => {
    if (!doc || !width || !canvas.current || !textLayer.current) return;
    let cancelled = false;
    let renderTask: { cancel(): void; promise: Promise<void> } | null = null;
    let text: { cancel(): void } | null = null;
    (async () => {
      const pdfjs = await import("pdfjs-dist");
      const p = await doc.getPage(current);
      if (cancelled) return;
      const base = p.getViewport({ scale: 1 });
      // Zoom 1 = the whole page fits on screen; zooming in from there.
      const fit = Math.min((Math.min(width, 1100) - 32) / base.width, (size.height - 48) / base.height);
      const scale = Math.min(4, Math.max(0.2, fit) * prefs.pdfZoom);
      const viewport = p.getViewport({ scale });
      const ratio = window.devicePixelRatio || 1;
      const c = canvas.current!;
      c.width = Math.floor(viewport.width * ratio);
      c.height = Math.floor(viewport.height * ratio);
      c.style.width = `${Math.floor(viewport.width)}px`;
      c.style.height = `${Math.floor(viewport.height)}px`;
      renderTask = p.render({ canvas: c, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
      await renderTask.promise.catch(() => {});
      if (cancelled) return;
      const tl = textLayer.current!;
      tl.replaceChildren();
      tl.style.setProperty("--total-scale-factor", String(scale));
      tl.style.width = `${Math.floor(viewport.width)}px`;
      tl.style.height = `${Math.floor(viewport.height)}px`;
      const layer = new pdfjs.TextLayer({ textContentSource: p.streamTextContent(), container: tl, viewport });
      text = layer;
      await layer.render().catch(() => {});
    })();
    return () => {
      cancelled = true;
      renderTask?.cancel();
      text?.cancel();
    };
  }, [doc, current, width, size.height, prefs.pdfZoom]);

  // Report position.
  useEffect(() => {
    if (!doc) return;
    const atEnd = isPreview && current >= pageCount;
    callbacks.current.onLocation({
      locator: { format: "pdf", page: current },
      percent: (current / pdf.pageCount) * 100,
      label: `Page ${current} of ${pdf.pageCount}`,
      atBoundary: atEnd,
    });
  }, [doc, current, pageCount, isPreview, pdf.pageCount]);

  useImperativeHandle(
    ref,
    (): ReaderController => ({
      next: () => setPage((p) => Math.min(pageCount, p + 1)),
      prev: () => setPage((p) => Math.max(1, p - 1)),
      goTo: (l) => {
        if (l.format === "pdf") setPage(Math.min(Math.max(1, l.page), pageCount));
      },
      async search(query, signal) {
        if (!doc) return [];
        const q = query.toLocaleLowerCase();
        const out: SearchResult[] = [];
        for (let n = 1; n <= doc.numPages && out.length < 50; n++) {
          if (signal.aborted) break;
          const content = await (await doc.getPage(n)).getTextContent();
          const textOnPage = content.items.map((it) => ("str" in it ? it.str : "")).join(" ").replace(/\s+/g, " ");
          const lower = textOnPage.toLocaleLowerCase();
          let at = lower.indexOf(q);
          while (at !== -1 && out.length < 50) {
            out.push({
              id: `${n}-${at}`,
              label: `Page ${n}`,
              before: textOnPage.slice(Math.max(0, at - 50), at),
              match: textOnPage.slice(at, at + q.length),
              after: textOnPage.slice(at + q.length, at + q.length + 50),
              target: { format: "pdf", page: n } satisfies LocalLocator,
            });
            at = lower.indexOf(q, at + q.length);
          }
        }
        return out;
      },
      goToResult(r) {
        this.goTo(r.target as LocalLocator);
      },
      focus: () => stage.current?.focus(),
    }),
    [doc, pageCount],
  );

  const night = prefs.theme === "night";
  return (
    <div ref={stage} tabIndex={-1} className="h-full w-full overflow-auto outline-none" data-testid="pdf-stage" aria-label={`PDF page ${current}`}>
      <div className="mx-auto flex min-h-full w-fit flex-col items-center py-6">
        <div className="relative bg-white shadow-[0_4px_24px_rgb(0_0_0/0.18)]" style={night ? { filter: "invert(0.88) hue-rotate(180deg)" } : prefs.theme === "sepia" ? { filter: "sepia(0.35)" } : undefined}>
          <canvas ref={canvas} data-testid="pdf-canvas" data-page={current} aria-hidden />
          <div ref={textLayer} className="textLayer" />
        </div>
        {isPreview && current >= pageCount && doc ? (
          <p className="mt-6 max-w-md px-4 text-center text-sm italic opacity-80" data-testid="pdf-preview-end">
            The free preview ends after page {pageCount}. Pages {pageCount + 1}–{pdf.pageCount} are not included in the preview.
          </p>
        ) : null}
      </div>
    </div>
  );
}
