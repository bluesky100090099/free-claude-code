import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requestIp } from "@/server/admin/audit";
import { removeCover, setCover, UPLOAD_LIMITS } from "@/server/admin/books";
import { requireAdminRequest } from "@/server/admin/guard";
import { adminErrorResponse, readUpload } from "@/server/admin/http";
import { json, notFound, PRIVATE_HEADERS } from "@/server/content/http";
import { db } from "@/server/db/client";
import { books } from "@/server/db/schema";
import { storage } from "@/server/storage";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The cover of any book, drafts included, for the admin. Never publicly cached. */
export async function GET(req: Request, ctx: RouteContext<"/api/admin/books/[bookId]/cover">) {
  const admin = await requireAdminRequest(req, false);
  if (admin instanceof Response) return admin;
  const { bookId } = await ctx.params;
  if (!UUID.test(bookId)) return notFound();
  const [book] = await db.select({ coverKey: books.coverKey }).from(books).where(eq(books.id, bookId));
  if (!book?.coverKey) return notFound();
  const [bytes, meta] = await Promise.all([storage().get(book.coverKey), storage().stat(book.coverKey)]);
  if (!bytes || !meta) return notFound();
  return new Response(Buffer.from(bytes), { headers: { ...PRIVATE_HEADERS, "Content-Type": meta.contentType } });
}

export async function POST(req: Request, ctx: RouteContext<"/api/admin/books/[bookId]/cover">) {
  const admin = await requireAdminRequest(req, true);
  if (admin instanceof Response) return admin;
  const upload = await readUpload(req, UPLOAD_LIMITS.coverBytes);
  if (upload instanceof Response) return upload;
  const { bookId } = await ctx.params;
  try {
    await setCover(admin, bookId, upload.bytes, { ip: requestIp(req) });
    revalidatePath(`/admin/books/${bookId}`);
    return json({ ok: true }, { status: 201 });
  } catch (e) {
    return adminErrorResponse(e);
  }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/admin/books/[bookId]/cover">) {
  const admin = await requireAdminRequest(req, true);
  if (admin instanceof Response) return admin;
  const { bookId } = await ctx.params;
  try {
    await removeCover(admin, bookId, { ip: requestIp(req) });
    revalidatePath(`/admin/books/${bookId}`);
    return json({ ok: true });
  } catch (e) {
    return adminErrorResponse(e);
  }
}
