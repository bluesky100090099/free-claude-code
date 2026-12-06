import Link from "next/link";
import { asc, ne } from "drizzle-orm";
import { formatPrice } from "@/lib/format";
import { listMemberships } from "@/server/admin/commerce";
import { dateOnly } from "../format";
import { requireAdminPage } from "@/server/admin/guard";
import { listPlans } from "@/server/admin/members";
import { db } from "@/server/db/client";
import { books } from "@/server/db/schema";
import { getStoreSettings } from "@/server/settings/store";
import { PlanForm } from "./PlanForm";

export const metadata = { title: "Memberships" };

const SUB_FILTERS = [["", "All"], ["active", "Active"], ["past_due", "Payment overdue"], ["expired", "Ended"], ["incomplete", "Unfinished checkout"]] as const;

export default async function Memberships(props: PageProps<"/admin/memberships">) {
  await requireAdminPage("/admin/memberships");
  const q = await props.searchParams;
  const [plans, bookList, members, store] = await Promise.all([listPlans(), db.select({ id: books.id, title: books.title }).from(books).where(ne(books.status, "archived")).orderBy(asc(books.title)), listMemberships({ status: typeof q.status === "string" ? q.status : undefined, page: Number(q.page) || 1 }), getStoreSettings()]);
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="font-display text-4xl">Memberships</h1>
        <p className="mt-1 max-w-3xl text-ink-soft">
          Plans describe what a membership includes. Billed memberships start and renew only when the payment provider confirms payment; they can’t be activated here. To give someone a complimentary membership, open their page under Readers.
        </p>
      </div>
      <section className="card p-5" aria-labelledby="members-h">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="members-h" className="text-lg font-semibold">Members</h2>
          <nav aria-label="Filter memberships" className="flex flex-wrap gap-2">
            {SUB_FILTERS.map(([v, label]) => (
              <Link key={v} href={v ? `/admin/memberships?status=${v}` : "/admin/memberships"} className={`rounded-full border px-3 py-1 text-xs ${members.status === (v || undefined) ? "border-brass bg-brass/10" : "border-line"}`}>
                {label}
              </Link>
            ))}
          </nav>
        </div>
        {members.rows.length === 0 ? (
          <p className="text-sm text-muted">No memberships.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="memberships-table">
              <thead className="text-left text-ink-soft">
                <tr>
                  <th className="p-2">Reader</th>
                  <th className="p-2">Plan</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Until</th>
                  <th className="p-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {members.rows.map((m) => (
                  <tr key={m.id}>
                    <td className="p-2">
                      <Link href={`/admin/memberships/${m.id}`} className="font-medium hover:underline">
                        {m.email}
                      </Link>
                    </td>
                    <td className="p-2">{m.plan}</td>
                    <td className="p-2">
                      {m.status}
                      {m.cancelAtPeriodEnd ? " (ending)" : ""}
                    </td>
                    <td className="p-2">{dateOnly(m.currentPeriodEnd)}</td>
                    <td className="p-2">{m.provider === "manual" ? "given by admin" : m.provider === "sandbox" ? "test" : m.provider}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-xs text-muted">
          {members.total} membership{members.total === 1 ? "" : "s"} · page {members.page} of {members.pages}
        </p>
      </section>
      {plans.map((p) => (
        <section key={p.id} className="card p-5" aria-label={p.name}>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">
              {p.name} <span className="font-normal text-ink-soft">· {formatPrice(p.priceCents, p.currency)} / {p.interval}</span>
            </h2>
            <span className="text-sm text-muted">
              {p.liveMembers} live member{p.liveMembers === 1 ? "" : "s"}
              {p.active ? "" : " · not offered"}
            </span>
          </div>
          <PlanForm plan={p} books={bookList} />
        </section>
      ))}
      <section className="card p-5" aria-labelledby="new-plan-h">
        <h2 id="new-plan-h" className="mb-3 text-lg font-semibold">New plan</h2>
        <PlanForm books={bookList} defaultCurrency={store.defaultCurrency} />
      </section>
    </div>
  );
}
