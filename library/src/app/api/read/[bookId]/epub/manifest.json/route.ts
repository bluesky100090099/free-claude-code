import { authorLine } from "@/lib/format";
import { epubBoundaryFor } from "@/server/content/access";
import { buildReaderManifest } from "@/server/content/delivery";
import { json, notFound, readingGuard } from "@/server/content/http";
import { bookAuthors } from "@/server/catalog/books";

export async function GET(req: Request, ctx: RouteContext<"/api/read/[bookId]/epub/manifest.json">) {
  const { bookId } = await ctx.params;
  const rc = await readingGuard(req, bookId);
  if (rc instanceof Response) return rc;
  if (!rc.epub) return notFound();
  const boundary = epubBoundaryFor(rc);
  return json(
    buildReaderManifest({
      bookId: rc.book.id,
      title: rc.book.title,
      author: authorLine(await bookAuthors(rc.book.id)),
      manifest: rc.epub.manifest,
      boundary,
      isPreview: rc.access.level !== "full",
    }),
    { headers: { "Content-Type": "application/webpub+json; charset=utf-8" } },
  );
}
