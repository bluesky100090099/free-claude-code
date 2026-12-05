import { json, readingGuard } from "@/server/content/http";
import { readerInfo } from "@/server/content/reader-info";

export async function GET(req: Request, ctx: RouteContext<"/api/read/[bookId]/info">) {
  const { bookId } = await ctx.params;
  const rc = await readingGuard(req, bookId);
  if (rc instanceof Response) return rc;
  return json(readerInfo(rc));
}
