import { json } from "@/server/content/http";
import { progressSchema } from "@/server/content/locator";
import { personalGuard } from "@/server/reading/guard";
import { getProgress, saveProgress } from "@/server/reading/personal";

export async function GET(req: Request, ctx: RouteContext<"/api/me/progress/[bookId]">) {
  const g = await personalGuard(req, (await ctx.params).bookId, false);
  if (g instanceof Response) return g;
  return json({ progress: await getProgress(g.userId, g.bookId) });
}

export async function PUT(req: Request, ctx: RouteContext<"/api/me/progress/[bookId]">) {
  const g = await personalGuard(req, (await ctx.params).bookId, true);
  if (g instanceof Response) return g;
  const parsed = progressSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Invalid reading position." }, { status: 400 });
  await saveProgress(g.userId, g.bookId, parsed.data.locator, parsed.data.percent);
  return json({ ok: true });
}
