import { epubBoundaryFor } from "@/server/content/access";
import { buildPositions } from "@/server/content/delivery";
import { json, notFound, readingGuard } from "@/server/content/http";

export async function GET(req: Request, ctx: RouteContext<"/api/read/[bookId]/epub/positions.json">) {
  const { bookId } = await ctx.params;
  const rc = await readingGuard(req, bookId);
  if (rc instanceof Response) return rc;
  if (!rc.epub) return notFound();
  return json(buildPositions(rc.book.id, rc.epub.manifest, epubBoundaryFor(rc), rc.access.level !== "full"), {
    headers: { "Content-Type": "application/vnd.readium.position-list+json; charset=utf-8" },
  });
}
