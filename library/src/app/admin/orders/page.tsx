import Link from "next/link";
import { formatPrice } from "@/lib/format";
import { listOrders } from "@/server/admin/commerce";
import { requireAdminPage } from "@/server/admin/guard";
import { dateTime } from "../format";

export const metadata = { title: "Orders" };

const FILTERS = [["", "All"], ["paid", "Paid"], ["pending", "Pending"], ["refunded", "Refunded"], ["failed", "Failed"], ["canceled", "Cancelled"]] as const;

export default async function Orders(props: PageProps<"/admin/orders">) {
  await requireAdminPage("/admin/orders");
  const q = await props.searchParams;
  const list = await listOrders({ status: typeof q.status === "string" ? q.status : undefined, page: Number(q.page) || 1 });
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="font-display text-4xl">Orders</h1>
        <p className="mt-1 max-w-3xl text-ink-soft">
          Every book purchase. Orders become paid only when the payment provider confirms them; they can’t be marked paid here. Test (sandbox) orders are labelled and involve no real money.
        </p>
      </div>
      <nav aria-label="Filter orders" className="flex flex-wrap gap-2">
        {FILTERS.map(([v, label]) => (
          <Link key={v} href={v ? `/admin/orders?status=${v}` : "/admin/orders"} className={`rounded-full border px-3 py-1 text-sm ${list.status === (v || undefined) ? "border-brass bg-brass/10" : "border-line"}`}>
            {label}
          </Link>
        ))}
      </nav>
      {list.rows.length === 0 ? (
        <p className="text-muted">No orders.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm" data-testid="orders-table">
            <thead className="text-left text-ink-soft">
              <tr>
                <th className="p-3">Date</th>
                <th className="p-3">Reader</th>
                <th className="p-3">Book</th>
                <th className="p-3">Total</th>
                <th className="p-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.rows.map((o) => (
                <tr key={o.id}>
                  <td className="p-3">
                    <Link href={`/admin/orders/${o.id}`} className="font-medium hover:underline">
                      {dateTime(o.createdAt)}
                    </Link>
                  </td>
                  <td className="p-3">{o.email}</td>
                  <td className="p-3">{o.title ?? "—"}</td>
                  <td className="p-3">{formatPrice(o.totalCents, o.currency)}</td>
                  <td className="p-3">
                    {o.status}
                    {o.provider === "sandbox" ? <span className="ml-2 rounded-full bg-parchment px-2 py-0.5 text-xs">test</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm text-muted">
        {list.total} order{list.total === 1 ? "" : "s"} · page {list.page} of {list.pages}
        {list.page < list.pages ? (
          <>
            {" · "}
            <Link href={`/admin/orders?${new URLSearchParams({ ...(list.status ? { status: list.status } : {}), page: String(list.page + 1) })}`} className="underline">
              Next page
            </Link>
          </>
        ) : null}
      </p>
    </div>
  );
}
