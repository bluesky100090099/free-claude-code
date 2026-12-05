import { epubBoundaryFor } from "@/server/content/access";
import { loadEpubPackage } from "@/server/content/delivery";
import { json, notFound, readingGuard } from "@/server/content/http";
import { searchEpub } from "@/server/content/search";

export async function GET(req: Request, ctx: RouteContext<"/api/read/[bookId]/epub/search">) {
  const { bookId } = await ctx.params;
  const q = new URL(req.url).searchParams.get("q") ?? "";
  if (q.trim().length < 2 || q.length > 100) return json({ error: "Search for 2 to 100 characters." }, { status: 400 });
  const rc = await readingGuard(req, bookId);
  if (rc instanceof Response) return rc;
  if (!rc.epub) return notFound();
  const hits = await searchEpub({ bookId: rc.book.id, pkg: await loadEpubPackage(rc.epub), manifest: rc.epub.manifest, boundary: epubBoundaryFor(rc), query: q });
  return json({ query: q, hits, limitedToPreview: rc.access.level !== "full" });
}
