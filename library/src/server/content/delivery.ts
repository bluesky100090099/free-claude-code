import "server-only";
import { Element, Text } from "domhandler";
import { getAttributeValue } from "domutils";
import type { EpubBoundary } from "@/domain/preview";
import { chapterAccess } from "@/domain/preview";
import type { EpubManifest, EpubResource } from "@/server/db/schema";
import { storage } from "@/server/storage";
import { openEpub, readEntry, readEntryText, resolveHref, type EpubPackage } from "./epub";
import { positionReadable, readableChapterCount } from "./access";
import { blocks, body, contentRoot, findAll, parseXhtml, sanitize, sanitizeCss, serializeXhtml, truncateBlocks } from "./xhtml";

/* ------------------------------------------------------------------ package cache */

/**
 * Opened EPUB packages, keyed by storage key + checksum so a replaced file is never served
 * stale. Small LRU: on a serverless platform each instance keeps its own short-lived copy.
 */
const CACHE_SIZE = 8;
const cache = new Map<string, Promise<EpubPackage>>();

export function loadEpubPackage(file: { storageKey: string; sha256: string }): Promise<EpubPackage> {
  const key = `${file.storageKey}#${file.sha256}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const p = (async () => {
    const bytes = await storage().get(file.storageKey);
    if (!bytes) throw new Error(`Missing stored file ${file.storageKey}`);
    return openEpub(bytes);
  })();
  p.catch(() => cache.delete(key));
  cache.set(key, p);
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return p;
}

/* ------------------------------------------------------------------ URLs */

/** Base URL for a book's EPUB resources. Chapter-relative links resolve under it. */
export const epubBase = (bookId: string) => `/api/read/${bookId}/epub`;
/**
 * Hrefs in the reader manifest are relative to the manifest URL (…/epub/manifest.json):
 * Readium resolves reading-order links against it.
 */
export const resourceHref = (zipPath: string) => `res/${zipPath.split("/").map(encodeURIComponent).join("/")}`;
export const PREVIEW_END_HREF = "preview-end.xhtml";

/* ------------------------------------------------------------------ RWPM */

const CHARS_PER_POSITION = 1024;

/** Readable text length of each chapter in the reading order, for this boundary. */
function readableLengths(manifest: EpubManifest, boundary: EpubBoundary): number[] {
  const n = readableChapterCount(boundary);
  return manifest.chapters.slice(0, n).map((c) => {
    const a = chapterAccess(boundary, c.index);
    if (a.kind === "partial") return c.blockLengths.slice(0, a.blockLimit).reduce((s, x) => s + x, 0);
    return c.textLength;
  });
}

export type ReaderManifestOptions = { bookId: string; title: string; author: string; manifest: EpubManifest; boundary: EpubBoundary; isPreview: boolean };

/**
 * A Readium Web Publication Manifest that lists only what this viewer may read: full
 * chapters, the truncated boundary chapter, and a synthetic "end of preview" page.
 * Locked chapters are absent, so the navigator has nothing to request for them.
 */
export function buildReaderManifest(o: ReaderManifestOptions) {
  const base = epubBase(o.bookId);
  const n = readableChapterCount(o.boundary);
  const readingOrder = o.manifest.chapters.slice(0, n).map((c) => ({
    href: resourceHref(c.path),
    type: "application/xhtml+xml",
    title: c.title,
  }));
  if (o.isPreview) readingOrder.push({ href: PREVIEW_END_HREF, type: "application/xhtml+xml", title: "End of the free preview" });

  const allowed = new Set(o.manifest.chapters.slice(0, n).map((c) => c.path));
  const toc = o.manifest.toc
    .filter((t) => allowed.has(o.manifest.chapters[t.chapterIndex]?.path ?? ""))
    .map((t) => ({
      href: resourceHref(o.manifest.chapters[t.chapterIndex].path) + (t.fragment ? `#${encodeURIComponent(t.fragment)}` : ""),
      type: "application/xhtml+xml",
      title: t.title,
    }));

  return {
    "@context": "https://readium.org/webpub-manifest/context.jsonld",
    metadata: {
      "@type": "http://schema.org/Book",
      conformsTo: "https://readium.org/webpub-manifest/profiles/epub",
      title: o.title,
      author: o.author,
      language: o.manifest.language || "en",
      readingProgression: "ltr",
    },
    links: [
      { rel: "self", href: `${base}/manifest.json`, type: "application/webpub+json" },
      { href: "positions.json", type: "application/vnd.readium.position-list+json" },
    ],
    readingOrder,
    resources: [],
    toc,
  };
}

/** Positions for the reading order above (roughly one per 1024 characters, at least one per document). */
export function buildPositions(bookId: string, manifest: EpubManifest, boundary: EpubBoundary, isPreview: boolean) {
  const lens = readableLengths(manifest, boundary);
  const docs = lens.map((len, i) => ({ href: resourceHref(manifest.chapters[i].path), count: Math.max(1, Math.ceil(len / CHARS_PER_POSITION)), title: manifest.chapters[i].title }));
  if (isPreview) docs.push({ href: PREVIEW_END_HREF, count: 1, title: "End of the free preview" });
  const total = docs.reduce((s, d) => s + d.count, 0);
  const positions: unknown[] = [];
  let pos = 1;
  for (const d of docs) {
    for (let k = 0; k < d.count; k++) {
      positions.push({
        href: d.href,
        type: "application/xhtml+xml",
        title: d.title,
        locations: { position: pos, progression: k / d.count, totalProgression: (pos - 1) / total },
      });
      pos++;
    }
  }
  return { total, positions };
}

/* ------------------------------------------------------------------ resources */

export type ServedResource = { body: Uint8Array | string; contentType: string };

/**
 * Return a resource from the package if, and only if, this viewer may read it.
 * - Chapters: full chapters as-is, the boundary chapter truncated to the boundary block;
 *   both sanitised. Locked chapters: null.
 * - Images/styles: only once their first use is readable. Fonts: with chapter 0.
 * - Anything not declared in the OPF manifest (or the nav/NCX): null.
 */
export async function serveEpubResource(o: {
  bookId: string;
  pkg: EpubPackage;
  manifest: EpubManifest;
  boundary: EpubBoundary;
  zipPath: string;
}): Promise<ServedResource | null> {
  const { manifest, boundary, zipPath, pkg } = o;
  const chapter = manifest.chapters.find((c) => c.path === zipPath);
  if (chapter) {
    const access = chapterAccess(boundary, chapter.index);
    if (access.kind === "locked") return null;
    const source = await readEntryText(pkg, zipPath);
    if (source === null) return null;
    const html = renderChapter(o.bookId, manifest, boundary, zipPath, source, access.kind === "partial" ? access.blockLimit : null);
    return { body: html, contentType: "application/xhtml+xml; charset=utf-8" };
  }

  const res = manifest.resources.find((r) => r.path === zipPath);
  if (!res || !resourceReadable(res, boundary)) return null;
  const bytes = await readEntry(pkg, zipPath);
  if (!bytes) return null;
  if (res.kind === "style") {
    return { body: sanitizeCss(new TextDecoder().decode(bytes)), contentType: "text/css; charset=utf-8" };
  }
  return { body: bytes, contentType: safeMediaType(res) };
}

export function resourceReadable(res: EpubResource, boundary: EpubBoundary): boolean {
  if (res.kind === "other") return false;
  if (!res.firstUse) return false;
  return positionReadable(boundary, res.firstUse.chapterIndex, res.firstUse.blockIndex);
}

const SAFE_TYPES = /^(image\/(png|jpeg|gif|webp|avif|svg\+xml)|font\/(otf|ttf|woff2?)|application\/(font-woff|x-font-ttf|x-font-otf|vnd\.ms-opentype|font-sfnt))$/;

function safeMediaType(res: EpubResource): string {
  // Never let a package declare text/html (or anything scriptable) for a "font" or "image".
  return SAFE_TYPES.test(res.mediaType) ? res.mediaType : "application/octet-stream";
}

/** Truncate (when needed), sanitise and rewrite links in one chapter document. */
export function renderChapter(bookId: string, manifest: EpubManifest, boundary: EpubBoundary, chapterPath: string, source: string, blockLimit: number | null): string {
  const doc = parseXhtml(source);
  const b = body(doc);
  if (b && blockLimit !== null) {
    const root = contentRoot(b);
    truncateBlocks(root, blockLimit);
    // The same block function decided the boundary at upload time; check it held.
    if (blocks(root).length > blockLimit) throw new Error("Preview truncation did not reach the boundary");
    root.children.push(previewCutMarker(root));
  }
  sanitize(doc);

  // Links into locked chapters are disabled rather than left to fail.
  const lockedPaths = new Set(manifest.chapters.filter((c) => chapterAccess(boundary, c.index).kind === "locked").map((c) => c.path));
  for (const a of findAll(doc.children, (e) => e.name.replace(/^.*:/, "") === "a")) {
    const href = getAttributeValue(a, "href");
    if (!href || href.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
    const target = resolveHref(chapterPath, href.split("#")[0]);
    if (target && lockedPaths.has(target)) {
      delete a.attribs.href;
      a.attribs["data-ll-locked"] = "true";
      a.attribs.title = "Not part of the free preview";
    }
  }
  return serializeXhtml(doc);
}

/** Visible marker at the exact point the preview stops inside the boundary chapter. */
function previewCutMarker(parent: Element): Element {
  const text = new Text("The free preview ends here.");
  const p = new Element("p", { "data-ll-preview-cut": "true", style: "margin: 2.5em 0 0; text-align: center; font-style: italic; opacity: 0.75;" }, [text]);
  text.parent = p;
  p.parent = parent;
  p.prev = parent.children[parent.children.length - 1] ?? null;
  if (p.prev) p.prev.next = p;
  return p;
}

/* ------------------------------------------------------------------ end of preview */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function previewEndDocument(o: { title: string; lockedChapters: number; sharePercent: number }): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><meta charset="utf-8"/><title>End of the free preview</title>
<style>
  body { text-align: center; padding: 3em 1em; }
  .rule { letter-spacing: 0.6em; opacity: 0.6; margin: 2em 0; }
  h1 { font-size: 1.6em; margin-bottom: 0.4em; }
</style></head>
<body>
  <section data-ll-preview-end="true" aria-labelledby="pe-title">
    <p class="rule" aria-hidden="true">* * *</p>
    <h1 id="pe-title">This is where the free preview of “${esc(o.title)}” ends.</h1>
    <p>You have read about ${Math.round(o.sharePercent)}% of the book. ${o.lockedChapters} more ${o.lockedChapters === 1 ? "chapter is" : "chapters are"} waiting.</p>
    <p>The reader’s panel below shows how to keep reading.</p>
  </section>
</body>
</html>`;
}
