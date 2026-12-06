import { and, eq } from "drizzle-orm";
import { getCurrentUser } from "@/server/auth/viewer";
import { db } from "@/server/db/client";
import { orders } from "@/server/db/schema";
import { capturePayPalOrder } from "@/server/payments/paypal";
import { enabledProvider } from "@/server/payments/registry";

/**
 * The reader comes back from PayPal after approving. We ask PayPal to capture the payment,
 * then show the return page. This request proves nothing by itself: the order is marked
 * paid only when PayPal's signed PAYMENT.CAPTURE.COMPLETED notification is verified.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const orderId = url.searchParams.get("order") ?? "";
  const token = url.searchParams.get("token") ?? "";
  const back = (q: string) => Response.redirect(new URL(`/checkout/return?${q}`, process.env.APP_URL ?? url.origin), 303);
  if (!/^[0-9a-f-]{36}$/.test(orderId)) return back("");
  if (!enabledProvider("paypal", req.headers.get("host"))) return back(`order=${orderId}`);
  const viewer = await getCurrentUser(req);
  if (!viewer) return Response.redirect(new URL(`/sign-in?next=${encodeURIComponent(`/checkout/return?order=${orderId}`)}`, process.env.APP_URL ?? url.origin), 303);
  const [order] = await db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.userId, viewer.id), eq(orders.provider, "paypal")));
  // The PayPal order id in the URL must be the one we created for this reader's order.
  if (!order || order.status !== "pending" || !order.providerRef || order.providerRef !== token) return back(`order=${orderId}`);
  try {
    await capturePayPalOrder(order.providerRef, order.id);
  } catch {
    return back(`order=${orderId}&problem=capture`);
  }
  return back(`order=${orderId}`);
}
