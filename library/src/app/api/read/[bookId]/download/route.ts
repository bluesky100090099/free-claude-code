import { getCurrentUserId } from "@/server/auth/viewer";
import { DOWNLOAD_LIMIT, downloadBook } from "@/server/content/download";
import { PRIVATE_HEADERS, tooMany } from "@/server/content/http";
import { clientKey, rateLimit } from "@/server/rate-limit";

/**
 * Download the original EPUB or PDF. Authorised per request from the session; there is no
 * stored or shareable link. Every successful download is recorded.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/read/[bookId]/download">) {
  const { bookId } = await ctx.params;
  const format = new URL(req.url).searchParams.get("format");
  if (format !== "epub" && format !== "pdf") return new Response("Choose format=epub or format=pdf.", { status: 400, headers: PRIVATE_HEADERS });
  const userId = await getCurrentUserId(req);
  if (!(await rateLimit(`download:${clientKey(req, userId)}`, DOWNLOAD_LIMIT.count, DOWNLOAD_LIMIT.windowSeconds))) return tooMany();
  const r = await downloadBook(userId, bookId, format);
  if (!r.ok) return new Response(r.message, { status: r.status, headers: { ...PRIVATE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(Buffer.from(r.bytes), {
    headers: {
      ...PRIVATE_HEADERS,
      "Content-Type": r.contentType,
      "Content-Disposition": `attachment; filename="${r.filename}"`,
      "Content-Length": String(r.bytes.byteLength),
    },
  });
}
