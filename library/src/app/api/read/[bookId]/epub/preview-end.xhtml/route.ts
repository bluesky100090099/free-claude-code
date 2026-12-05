import { epubPreviewShare } from "@/domain/preview";
import { epubBoundaryFor } from "@/server/content/access";
import { previewEndDocument } from "@/server/content/delivery";
import { notFound, PRIVATE_HEADERS, readingGuard } from "@/server/content/http";

export async function GET(req: Request, ctx: RouteContext<"/api/read/[bookId]/epub/preview-end.xhtml">) {
  const { bookId } = await ctx.params;
  const rc = await readingGuard(req, bookId);
  if (rc instanceof Response) return rc;
  if (!rc.epub || rc.access.level === "full") return notFound();
  const boundary = epubBoundaryFor(rc);
  const chapters = rc.epub.manifest.chapters;
  const html = previewEndDocument({
    title: rc.book.title,
    sharePercent: epubPreviewShare(chapters, boundary),
    lockedChapters: chapters.length - boundary.fullChapters,
  });
  return new Response(html, { headers: { ...PRIVATE_HEADERS, "Content-Type": "application/xhtml+xml; charset=utf-8" } });
}
