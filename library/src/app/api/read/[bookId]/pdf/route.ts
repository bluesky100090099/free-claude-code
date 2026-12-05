import { pdfPagesFor } from "@/server/content/access";
import { notFound, PRIVATE_HEADERS, readingGuard } from "@/server/content/http";
import { pdfBytesFor } from "@/server/content/pdf-delivery";

/**
 * The PDF for the reader. Viewers without full access receive a different file that
 * contains only the preview pages; the remaining pages never leave the server.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/read/[bookId]/pdf">) {
  const { bookId } = await ctx.params;
  const rc = await readingGuard(req, bookId);
  if (rc instanceof Response) return rc;
  if (!rc.pdf) return notFound();
  const full = rc.access.level === "full";
  const pages = pdfPagesFor(rc);
  const bytes = await pdfBytesFor(rc.pdf, rc.book.title, full, pages);
  if (!bytes) return notFound();
  return new Response(Buffer.from(bytes), {
    headers: {
      ...PRIVATE_HEADERS,
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
      "X-Preview-Pages": full ? "" : String(pages),
    },
  });
}
