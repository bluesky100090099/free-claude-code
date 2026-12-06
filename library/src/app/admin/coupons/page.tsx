import { asc, eq } from "drizzle-orm";
import { formatPrice } from "@/lib/format";
import { listCoupons } from "@/server/admin/coupons";
import { requireAdminPage } from "@/server/admin/guard";
import { db } from "@/server/db/client";
import { books } from "@/server/db/schema";
import { getStoreSettings } from "@/server/settings/store";
import { dateOnly } from "../format";
import { CouponToggle, NewCouponForm } from "./CouponForms";

export const metadata = { title: "Discount codes" };

export default async function Coupons() {
  await requireAdminPage("/admin/coupons");
  const [list, bookList, store] = await Promise.all([
    listCoupons(),
    db.select({ id: books.id, title: books.title }).from(books).where(eq(books.purchasable, true)).orderBy(asc(books.title)),
    getStoreSettings(),
  ]);
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="font-display text-4xl">Discount codes</h1>
        <p className="mt-1 max-w-3xl text-ink-soft">
          Codes take money off a single book bought on its own. The reduced price is fixed when the reader starts checkout, and the payment must match it exactly. A code’s terms can’t be edited later: switch it off and create a new one.
        </p>
      </div>
      <section className="card p-5" aria-labelledby="new-coupon-h">
        <h2 id="new-coupon-h" className="mb-3 text-lg font-semibold">
          New code
        </h2>
        <NewCouponForm books={bookList} defaultCurrency={store.defaultCurrency} />
      </section>
      <section className="card p-5" aria-labelledby="coupons-h">
        <h2 id="coupons-h" className="mb-3 text-lg font-semibold">
          Codes
        </h2>
        {list.length === 0 ? (
          <p className="text-sm text-muted">No discount codes yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="coupons-table">
              <thead className="text-left text-ink-soft">
                <tr>
                  <th className="p-2">Code</th>
                  <th className="p-2">Discount</th>
                  <th className="p-2">Applies to</th>
                  <th className="p-2">Valid</th>
                  <th className="p-2">Used</th>
                  <th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((c) => (
                  <tr key={c.id} data-testid={`coupon-${c.code}`}>
                    <td className="p-2">
                      <span className="font-mono font-semibold">{c.code}</span>
                      {c.description ? <span className="block text-xs text-muted">{c.description}</span> : null}
                    </td>
                    <td className="p-2">{c.percentOff !== null ? `${c.percentOff}% off` : `${formatPrice(c.amountOffCents ?? 0, c.currency ?? "")} off`}</td>
                    <td className="p-2">{c.scope === "all_books" ? "All books" : c.books.join(", ") || "—"}</td>
                    <td className="p-2">
                      {c.startsAt ? `from ${dateOnly(c.startsAt)}` : "now"}
                      {c.endsAt ? ` until ${dateOnly(c.endsAt)}` : ""}
                    </td>
                    <td className="p-2">
                      {c.paid} paid{c.open ? `, ${c.open} in checkout` : ""}
                      {c.refunded ? `, ${c.refunded} refunded` : ""}
                      {c.maxRedemptions !== null ? ` · limit ${c.maxRedemptions}` : ""}
                      {c.oncePerReader ? " · once per reader" : ""}
                    </td>
                    <td className="p-2">
                      <span className={c.active ? "text-moss" : "text-muted"}>{c.active ? "On" : "Off"}</span>
                      <div className="mt-1">
                        <CouponToggle id={c.id} code={c.code} active={c.active} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
