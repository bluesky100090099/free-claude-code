import { UUID_RE } from "@/server/content/access";
import { json } from "@/server/content/http";
import { bookmarkSchema } from "@/server/content/locator";
import { personalGuard } from "@/server/reading/guard";
import { addBookmark, deleteBookmark, listBookmarks } from "@/server/reading/personal";

export async function GET(req: Request, ctx: RouteContext<"/api/me/bookmarks/[bookId]">) {
  const g = await personalGuard(req, (await ctx.params).bookId, false);
  if (g instanceof Response) return g;
  return json({ bookmarks: await listBookmarks(g.userId, g.bookId) });
}

export async function POST(req: Request, ctx: RouteContext<"/api/me/bookmarks/[bookId]">) {
  const g = await personalGuard(req, (await ctx.params).bookId, true);
  if (g instanceof Response) return g;
  const parsed = bookmarkSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Invalid bookmark." }, { status: 400 });
  const bm = await addBookmark(g.userId, g.bookId, parsed.data.locator, parsed.data.label);
  if (!bm) return json({ error: "Bookmark limit reached for this book." }, { status: 409 });
  return json({ bookmark: bm }, { status: 201 });
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/me/bookmarks/[bookId]">) {
  const g = await personalGuard(req, (await ctx.params).bookId, true);
  if (g instanceof Response) return g;
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!UUID_RE.test(id)) return json({ error: "Invalid bookmark id." }, { status: 400 });
  return (await deleteBookmark(g.userId, g.bookId, id)) ? json({ ok: true }) : json({ error: "Not found" }, { status: 404 });
}
