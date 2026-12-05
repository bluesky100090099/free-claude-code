import "server-only";
import { storage } from "@/server/storage";
import { buildPreviewPdf } from "./pdf";

/**
 * The bytes the viewer may download for a PDF book: the original for full access, or a
 * separate preview file holding only pages 1..pages. Previews are generated once per
 * (file checksum, page count) and kept in private storage.
 */
export async function pdfBytesFor(file: { storageKey: string; sha256: string }, title: string, full: boolean, pages: number): Promise<Uint8Array | null> {
  const store = storage();
  if (full) return store.get(file.storageKey);
  if (pages <= 0) return null;
  const key = `previews/${file.sha256.slice(0, 40)}-${pages}.pdf`;
  const cached = await store.get(key);
  if (cached) return cached;
  const original = await store.get(file.storageKey);
  if (!original) return null;
  const preview = await buildPreviewPdf(original, pages, `${title} (free preview)`);
  await store.put(key, preview, "application/pdf");
  return preview;
}
