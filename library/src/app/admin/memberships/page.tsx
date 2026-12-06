import { asc, ne } from "drizzle-orm";
import { formatPrice } from "@/lib/format";
import { requireAdminPage } from "@/server/admin/guard";
import { listPlans } from "@/server/admin/members";
import { db } from "@/server/db/client";
import { books } from "@/server/db/schema";
import { PlanForm } from "./PlanForm";

export const metadata = { title: "Memberships" };

export default async function Memberships() {
  await requireAdminPage("/admin/memberships");
  const [plans, bookList] = await Promise.all([listPlans(), db.select({ id: books.id, title: books.title }).from(books).where(ne(books.status, "archived")).orderBy(asc(books.title))]);
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="font-display text-4xl">Memberships</h1>
        <p className="mt-1 max-w-3xl text-ink-soft">
          Plans describe what a membership includes. Payments aren’t enabled, so nobody can subscribe yet; prices are shown for information. To give someone a membership by hand, open their page under Readers.
        </p>
      </div>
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
        <PlanForm books={bookList} />
      </section>
    </div>
  );
}
