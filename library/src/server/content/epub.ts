/**
 * EPUB package reading: validation, manifest building and resource access.
 * Pure functions over bytes, so they are unit-testable without storage or a database.
 */
import path from "node:path/posix";
import { XMLParser } from "fast-xml-parser";
import JSZip from "jszip";
import { getAttributeValue } from "domutils";
import type { Element } from "domhandler";
import type { ChapterManifest, EpubManifest, EpubResource, TocEntry } from "@/server/db/schema";
import {
  blockLength,
  blocks,
  body,
  byName,
  contentRoot,
  findAll,
  findFirst,
  imageRefs,
  parseXhtml,
  plainText,
} from "./xhtml";

export const EPUB_MANIFEST_VERSION = 1;

export const EPUB_LIMITS = {
  maxEntries: 5000,
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalBytes: 400 * 1024 * 1024,
};

export class EpubError extends Error {}

export type EpubPackage = {
  zip: JSZip;
  opfPath: string;
  /** zip path → media type, for every item declared in the OPF manifest. */
  items: Map<string, { id: string; mediaType: string; properties: string }>;
  spine: { path: string; linear: boolean }[];
  title: string;
  language: string;
  navPath: string | null;
  ncxPath: string | null;
};

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  processEntities: false,
  isArray: (name) => ["item", "itemref", "rootfile", "navPoint", "meta"].includes(name),
});

const asText = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "#text" in v) return String((v as { "#text": unknown })["#text"]);
  if (Array.isArray(v)) return asText(v[0]);
  return "";
};

/** Resolve an href relative to a document, refusing anything that escapes the package. */
export function resolveHref(fromPath: string, href: string): string | null {
  const clean = href.split("#")[0].split("?")[0];
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith("/")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    return null;
  }
  const joined = path.normalize(path.join(path.dirname(fromPath), decoded));
  if (joined.startsWith("..") || joined.startsWith("/") || joined === ".") return null;
  return joined;
}

async function readText(zip: JSZip, p: string): Promise<string> {
  const f = zip.file(p);
  if (!f) throw new EpubError(`Missing file in EPUB: ${p}`);
  return f.async("string");
}

export async function openEpub(bytes: Uint8Array): Promise<EpubPackage> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new EpubError("Not a valid ZIP/EPUB file");
  }
  const entries = Object.values(zip.files);
  if (entries.length > EPUB_LIMITS.maxEntries) throw new EpubError("EPUB has too many files");
  let total = 0;
  for (const e of entries) {
    // Declared size from the central directory; checked before anything is inflated.
    const size = (e as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
    if (size > EPUB_LIMITS.maxEntryBytes) throw new EpubError(`EPUB entry too large: ${e.name}`);
    total += size;
  }
  if (total > EPUB_LIMITS.maxTotalBytes) throw new EpubError("EPUB expands to more than the allowed size");

  const mimetype = zip.file("mimetype");
  if (!mimetype || (await mimetype.async("string")).trim() !== "application/epub+zip") {
    throw new EpubError("Missing or wrong EPUB mimetype");
  }

  // DRM: Adobe ADEPT and similar schemes add rights.xml and list encrypted resources in
  // encryption.xml. Only the standard font-obfuscation algorithms are acceptable there.
  if (zip.file("META-INF/rights.xml")) throw new EpubError("This EPUB is protected with DRM. Upload the DRM-free original.");
  const encryption = zip.file("META-INF/encryption.xml");
  if (encryption) {
    const algorithms = [...(await encryption.async("string")).matchAll(/Algorithm\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]);
    const fontObfuscation = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);
    if (algorithms.some((a) => !fontObfuscation.has(a))) throw new EpubError("This EPUB is encrypted or protected with DRM. Upload the DRM-free original.");
  }

  const container = xml.parse(await readText(zip, "META-INF/container.xml"));
  const rootfile = container?.container?.rootfiles?.rootfile?.[0];
  const opfPath = rootfile?.["@full-path"];
  if (typeof opfPath !== "string" || resolveHref("", opfPath) !== path.normalize(opfPath)) {
    throw new EpubError("EPUB container does not point to a package document");
  }

  const opf = xml.parse(await readText(zip, opfPath))?.package;
  if (!opf?.manifest || !opf?.spine) throw new EpubError("Invalid package document");

  const items = new Map<string, { id: string; mediaType: string; properties: string }>();
  const byId = new Map<string, string>();
  for (const it of opf.manifest.item ?? []) {
    const p = resolveHref(opfPath, String(it["@href"] ?? ""));
    if (!p) continue;
    items.set(p, { id: String(it["@id"]), mediaType: String(it["@media-type"] ?? ""), properties: String(it["@properties"] ?? "") });
    byId.set(String(it["@id"]), p);
  }
  const spine = (opf.spine.itemref ?? [])
    .map((r: Record<string, string>) => ({ path: byId.get(r["@idref"]) ?? "", linear: r["@linear"] !== "no" }))
    .filter((s: { path: string }) => {
      const m = items.get(s.path)?.mediaType;
      return s.path && (m === "application/xhtml+xml" || m === "text/html");
    });
  if (spine.length === 0) throw new EpubError("EPUB has no readable chapters");

  const meta = opf.metadata ?? {};
  const navPath = [...items.entries()].find(([, v]) => v.properties.split(/\s+/).includes("nav"))?.[0] ?? null;
  const ncxId = opf.spine["@toc"];
  const ncxPath = ncxId ? (byId.get(String(ncxId)) ?? null) : null;

  return {
    zip,
    opfPath,
    items,
    spine,
    title: asText(meta.title).trim() || "Untitled",
    language: asText(meta.language).trim() || "en",
    navPath,
    ncxPath,
  };
}

function kindOf(mediaType: string): EpubResource["kind"] {
  if (mediaType.startsWith("image/")) return "image";
  if (mediaType === "text/css") return "style";
  if (mediaType.startsWith("font/") || /font|opentype|truetype|woff/.test(mediaType)) return "font";
  return "other";
}

async function readToc(pkg: EpubPackage, chapterIndex: Map<string, number>): Promise<TocEntry[]> {
  const entries: TocEntry[] = [];
  const add = (fromPath: string, href: string, title: string, depth: number) => {
    const p = resolveHref(fromPath, href);
    if (!p || !chapterIndex.has(p)) return;
    const frag = href.includes("#") ? href.split("#")[1] || null : null;
    entries.push({ title: title || "Untitled section", chapterIndex: chapterIndex.get(p)!, depth, fragment: frag });
  };

  if (pkg.navPath) {
    const doc = parseXhtml(await readText(pkg.zip, pkg.navPath));
    const navs = findAll(doc.children, byName("nav"));
    const toc = navs.find((n) => /\btoc\b/.test(getAttributeValue(n, "epub:type") ?? "")) ?? navs[0];
    const walk = (ol: Element, depth: number) => {
      for (const li of ol.children.filter((c): c is Element => c.type === "tag" && byName("li")(c as Element))) {
        const a = findFirst(li.children, byName("a"));
        if (a) add(pkg.navPath!, getAttributeValue(a, "href") ?? "", plainText(a), depth);
        const sub = li.children.find((c): c is Element => c.type === "tag" && byName("ol")(c as Element));
        if (sub) walk(sub, depth + 1);
      }
    };
    const ol = toc ? findFirst(toc.children, byName("ol")) : null;
    if (ol) walk(ol, 0);
  } else if (pkg.ncxPath) {
    const ncx = xml.parse(await readText(pkg.zip, pkg.ncxPath));
    const walk = (points: Record<string, unknown>[] | undefined, depth: number) => {
      for (const p of points ?? []) {
        const label = asText((p.navLabel as Record<string, unknown> | undefined)?.text);
        const src = String((p.content as Record<string, unknown> | undefined)?.["@src"] ?? "");
        add(pkg.ncxPath!, src, label, depth);
        walk(p.navPoint as Record<string, unknown>[] | undefined, depth + 1);
      }
    };
    walk(ncx?.ncx?.navMap?.navPoint, 0);
  }
  return entries;
}

/** Build the manifest stored with the file. Runs once at upload time. */
export async function buildEpubManifest(pkg: EpubPackage): Promise<EpubManifest> {
  const chapterIndex = new Map(pkg.spine.map((s, i) => [s.path, i]));
  const firstUse = new Map<string, { chapterIndex: number; blockIndex: number }>();
  const chapters: ChapterManifest[] = [];

  for (const [index, s] of pkg.spine.entries()) {
    const doc = parseXhtml(await readText(pkg.zip, s.path));
    const b = body(doc);
    const root = b ? contentRoot(b) : null;
    const bl = root ? blocks(root) : [];
    const blockLengths = bl.map(blockLength);
    bl.forEach((node, blockIndex) => {
      for (const ref of imageRefs(node)) {
        const p = resolveHref(s.path, ref);
        if (p && !firstUse.has(p)) firstUse.set(p, { chapterIndex: index, blockIndex });
      }
    });
    // Stylesheets linked from the chapter become readable together with the chapter.
    for (const link of findAll(doc.children, byName("link"))) {
      const p = resolveHref(s.path, getAttributeValue(link, "href") ?? "");
      if (p && !firstUse.has(p)) firstUse.set(p, { chapterIndex: index, blockIndex: 0 });
    }
    const heading = findFirst(doc.children, (e) => /^h[1-3]$/i.test(e.name.replace(/^.*:/, "")));
    const docTitle = findFirst(doc.children, byName("title"));
    chapters.push({
      index,
      path: s.path,
      title: (heading ? plainText(heading) : "") || (docTitle ? plainText(docTitle) : "") || `Section ${index + 1}`,
      linear: s.linear,
      textLength: blockLengths.reduce((a, n) => a + n, 0),
      blockLengths,
    });
  }

  const toc = await readToc(pkg, chapterIndex);
  for (const t of toc) {
    if (t.depth === 0 && !t.fragment && chapters[t.chapterIndex]) chapters[t.chapterIndex].title = t.title;
  }

  const resources: EpubResource[] = [];
  for (const [p, it] of pkg.items) {
    if (chapterIndex.has(p) || p === pkg.navPath || p === pkg.ncxPath) continue;
    const kind = kindOf(it.mediaType);
    resources.push({
      path: p,
      mediaType: it.mediaType,
      kind,
      // Fonts are needed to render any chapter; images and styles follow their first use.
      firstUse: kind === "font" ? { chapterIndex: 0, blockIndex: 0 } : (firstUse.get(p) ?? null),
    });
  }

  return {
    format: "epub",
    version: EPUB_MANIFEST_VERSION,
    title: pkg.title,
    language: pkg.language,
    chapters,
    toc: toc.length ? toc : chapters.map((c) => ({ title: c.title, chapterIndex: c.index, depth: 0, fragment: null })),
    resources,
    totalTextLength: chapters.reduce((a, c) => a + c.textLength, 0),
  };
}

export async function readEntry(pkg: Pick<EpubPackage, "zip">, p: string): Promise<Uint8Array | null> {
  const f = pkg.zip.file(p);
  return f ? f.async("uint8array") : null;
}
export async function readEntryText(pkg: Pick<EpubPackage, "zip">, p: string): Promise<string | null> {
  const f = pkg.zip.file(p);
  return f ? f.async("string") : null;
}
