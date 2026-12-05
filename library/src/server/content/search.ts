import "server-only";
import { chapterAccess, type EpubBoundary } from "@/domain/preview";
import type { EpubManifest } from "@/server/db/schema";
import { readableChapterCount } from "./access";
import { resourceHref } from "./delivery";
import type { EpubPackage } from "./epub";
import { readEntryText } from "./epub";
import { blocks, body, contentRoot, parseXhtml, plainText } from "./xhtml";

export type SearchHit = { chapterIndex: number; chapterTitle: string; href: string; progression: number; before: string; match: string; after: string };

/** Case-insensitive search over the text this viewer may read. Never touches locked text. */
export async function searchEpub(o: { bookId: string; pkg: EpubPackage; manifest: EpubManifest; boundary: EpubBoundary; query: string; limit?: number }): Promise<SearchHit[]> {
  const q = o.query.trim().toLocaleLowerCase();
  const limit = o.limit ?? 50;
  const hits: SearchHit[] = [];
  const n = readableChapterCount(o.boundary);
  for (const c of o.manifest.chapters.slice(0, n)) {
    const access = chapterAccess(o.boundary, c.index);
    const source = await readEntryText(o.pkg, c.path);
    const b = source ? body(parseXhtml(source)) : null;
    if (!b) continue;
    const bl = blocks(contentRoot(b));
    const readable = access.kind === "partial" ? bl.slice(0, access.blockLimit) : bl;
    const texts = readable.map((node) => plainText(node).replace(/\s+/g, " "));
    const total = texts.reduce((s, t) => s + t.length, 0) || 1;
    let offset = 0;
    for (const t of texts) {
      const lower = t.toLocaleLowerCase();
      let at = lower.indexOf(q);
      while (at !== -1) {
        hits.push({
          chapterIndex: c.index,
          chapterTitle: c.title,
          href: resourceHref(c.path),
          progression: Math.min(0.999, (offset + at) / total),
          before: t.slice(Math.max(0, at - 50), at),
          match: t.slice(at, at + q.length),
          after: t.slice(at + q.length, at + q.length + 50),
        });
        if (hits.length >= limit) return hits;
        at = lower.indexOf(q, at + q.length);
      }
      offset += t.length;
    }
  }
  return hits;
}
