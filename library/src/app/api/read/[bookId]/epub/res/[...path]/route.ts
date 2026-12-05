import { epubBoundaryFor } from "@/server/content/access";
import { loadEpubPackage, serveEpubResource } from "@/server/content/delivery";
import { forbidden, notFound, PRIVATE_HEADERS, readingGuard } from "@/server/content/http";
import { resolveHref } from "@/server/content/epub";

/**
 * One EPUB resource (chapter, image, stylesheet, font). Every request is authorised
 * against the viewer's current access; nothing here is publicly cacheable.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/read/[bookId]/epub/res/[...path]">) {
  const { bookId, path: segments } = await ctx.params;
  const rc = await readingGuard(req, bookId);
  if (rc instanceof Response) return rc;
  if (!rc.epub) return notFound();

  // Segments arrive decoded. Normalise against the package root; reject traversal.
  const zipPath = resolveHref("", segments.map(encodeURIComponent).join("/"));
  if (!zipPath) return notFound();

  const manifest = rc.epub.manifest;
  const known = manifest.chapters.some((c) => c.path === zipPath) || manifest.resources.some((r) => r.path === zipPath);
  if (!known) return notFound();

  const served = await serveEpubResource({ bookId: rc.book.id, pkg: await loadEpubPackage(rc.epub), manifest, boundary: epubBoundaryFor(rc), zipPath });
  if (!served) return forbidden();
  const body = typeof served.body === "string" ? served.body : Buffer.from(served.body);
  return new Response(body, { headers: { ...PRIVATE_HEADERS, "Content-Type": served.contentType } });
}

export const HEAD = GET;
