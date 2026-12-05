/**
 * PDF ingestion and preview generation (pdf-lib). A visitor never receives the
 * original file: they get a separate document containing only the preview pages.
 */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString, type PDFObject } from "pdf-lib";
import type { PdfManifest } from "@/server/db/schema";

export const PDF_MANIFEST_VERSION = 1;
export class PdfError extends Error {}

export async function openPdf(bytes: Uint8Array): Promise<PDFDocument> {
  if (Buffer.from(bytes.subarray(0, 1024)).indexOf("%PDF-") === -1) throw new PdfError("Not a PDF file");
  try {
    // Encrypted PDFs are rejected: we could not build a correct preview from them.
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    throw new PdfError(`Unreadable or encrypted PDF: ${(e as Error).message}`);
  }
}

function text(o: PDFObject | undefined): string {
  if (o instanceof PDFString || o instanceof PDFHexString) return o.decodeText();
  return "";
}

export function readOutline(doc: PDFDocument): PdfManifest["toc"] {
  const pages = doc.getPages().map((p) => p.ref);
  const pageOf = (dest: PDFObject | undefined): number | null => {
    const arr = dest instanceof PDFRef ? doc.context.lookup(dest) : dest;
    if (arr instanceof PDFArray) {
      const first = arr.get(0);
      if (first instanceof PDFRef) {
        const i = pages.findIndex((r) => r.objectNumber === first.objectNumber);
        return i >= 0 ? i + 1 : null;
      }
    }
    return null;
  };
  const out: PdfManifest["toc"] = [];
  const seen = new Set<number>();
  const walk = (ref: PDFObject | undefined, depth: number) => {
    let cur = ref;
    while (cur instanceof PDFRef && !seen.has(cur.objectNumber) && out.length < 2000) {
      seen.add(cur.objectNumber);
      const item = doc.context.lookup(cur);
      if (!(item instanceof PDFDict)) break;
      let page = pageOf(item.get(PDFName.of("Dest")));
      const action = item.lookup(PDFName.of("A"));
      if (page === null && action instanceof PDFDict) page = pageOf(action.get(PDFName.of("D")));
      const title = text(item.lookup(PDFName.of("Title"))).trim();
      if (page !== null && title) out.push({ title, page, depth });
      walk(item.get(PDFName.of("First")), depth + 1);
      cur = item.get(PDFName.of("Next"));
    }
  };
  const outlines = doc.catalog.lookup(PDFName.of("Outlines"));
  if (outlines instanceof PDFDict) walk(outlines.get(PDFName.of("First")), 0);
  return out;
}

export async function buildPdfManifest(doc: PDFDocument): Promise<PdfManifest> {
  return { format: "pdf", version: PDF_MANIFEST_VERSION, pageCount: doc.getPageCount(), toc: readOutline(doc) };
}

/** A new PDF that contains only pages 1..pages of the original (no outline, no JS, no attachments). */
export async function buildPreviewPdf(original: Uint8Array, pages: number, title: string): Promise<Uint8Array> {
  const src = await openPdf(original);
  const n = Math.max(0, Math.min(pages, src.getPageCount()));
  const out = await PDFDocument.create();
  out.setTitle(`${title} (free preview)`);
  out.setProducer("Lantern & Leaf preview");
  const copied = await out.copyPages(src, Array.from({ length: n }, (_, i) => i));
  for (const p of copied) {
    // Link annotations can point at pages that are not in the preview; drop them.
    p.node.delete(PDFName.of("Annots"));
    out.addPage(p);
  }
  return out.save();
}
