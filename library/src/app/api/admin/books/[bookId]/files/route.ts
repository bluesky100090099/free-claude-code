import { revalidatePath } from "next/cache";
import { requestIp } from "@/server/admin/audit";
import { attachBookFile, removeBookFile, UPLOAD_LIMITS } from "@/server/admin/books";
import { requireAdminRequest } from "@/server/admin/guard";
import { adminErrorResponse, readUpload } from "@/server/admin/http";
import { json } from "@/server/content/http";

const format = (req: Request) => {
  const f = new URL(req.url).searchParams.get("format");
  return f === "epub" || f === "pdf" ? f : null;
};

/** Upload (or replace) a book's EPUB or PDF. Administrators only; stored privately. */
export async function POST(req: Request, ctx: RouteContext<"/api/admin/books/[bookId]/files">) {
  const admin = await requireAdminRequest(req, true);
  if (admin instanceof Response) return admin;
  const fmt = format(req);
  if (!fmt) return json({ error: "Choose EPUB or PDF." }, { status: 400 });
  const upload = await readUpload(req, UPLOAD_LIMITS.bookBytes);
  if (upload instanceof Response) return upload;
  const { bookId } = await ctx.params;
  try {
    const result = await attachBookFile(admin, bookId, fmt, upload.bytes, upload.name, { ip: requestIp(req) });
    revalidatePath(`/admin/books/${bookId}`);
    return json({ ok: true, ...result }, { status: 201 });
  } catch (e) {
    return adminErrorResponse(e);
  }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/admin/books/[bookId]/files">) {
  const admin = await requireAdminRequest(req, true);
  if (admin instanceof Response) return admin;
  const fmt = format(req);
  if (!fmt) return json({ error: "Choose EPUB or PDF." }, { status: 400 });
  const { bookId } = await ctx.params;
  try {
    await removeBookFile(admin, bookId, fmt, { ip: requestIp(req) });
    revalidatePath(`/admin/books/${bookId}`);
    return json({ ok: true });
  } catch (e) {
    return adminErrorResponse(e);
  }
}
