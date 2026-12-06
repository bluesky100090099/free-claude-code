import { receiveWebhook } from "@/server/payments/webhook";

/** Payment provider webhooks. Authenticated by the provider's signature, not by a session. */
export async function POST(req: Request, ctx: RouteContext<"/api/payments/webhook/[provider]">) {
  const { provider } = await ctx.params;
  return receiveWebhook(provider, req);
}
