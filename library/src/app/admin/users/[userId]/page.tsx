import Link from "next/link";
import { notFound } from "next/navigation";
import { inArray } from "drizzle-orm";
import { describeUserAgent } from "@/server/account/settings";
import { requireAdminPage } from "@/server/admin/guard";
import { userDetail } from "@/server/admin/members";
import { db } from "@/server/db/client";
import { books, subscriptionPlans } from "@/server/db/schema";
import { dateOnly, dateTime } from "../../format";
import { EndMembership, EntitlementToggle, GrantForm, MembershipForm } from "./Forms";

export const metadata = { title: "Reader" };

export default async function UserPage(props: PageProps<"/admin/users/[userId]">) {
  const { userId } = await props.params;
  await requireAdminPage(`/admin/users/${userId}`);
  const d = await userDetail(userId);
  if (!d) notFound();
  const [grantable, plans] = await Promise.all([
    db.select({ id: books.id, title: books.title, status: books.status }).from(books).where(inArray(books.status, ["published", "archived"])).orderBy(books.title),
    db.select({ id: subscriptionPlans.id, name: subscriptionPlans.name }).from(subscriptionPlans).orderBy(subscriptionPlans.priceCents),
  ]);
  const { user } = d;
  return (
    <div className="grid gap-6">
      <div>
        <Link href="/admin/users" className="text-sm text-ink-soft hover:underline">
          ← All readers
        </Link>
        <h1 className="mt-2 font-display text-4xl">{user.name || user.email}</h1>
      </div>
      <section className="card p-5" aria-labelledby="acct-h">
        <h2 id="acct-h" className="mb-3 text-lg font-semibold">Account</h2>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-ink-soft">Email</dt>
          <dd>{user.email}</dd>
          <dt className="text-ink-soft">Email confirmed</dt>
          <dd>{user.emailVerified ? "Yes" : "Not yet"}</dd>
          <dt className="text-ink-soft">Role</dt>
          <dd>
            {user.role === "admin" ? "Administrator" : "Reader"} <span className="text-muted">(changed only with the provisioning command)</span>
          </dd>
          <dt className="text-ink-soft">Joined</dt>
          <dd>{dateTime(user.createdAt)}</dd>
          <dt className="text-ink-soft">Saved books</dt>
          <dd>{d.savedCount}</dd>
          <dt className="text-ink-soft">Active sessions</dt>
          <dd>{d.sessions.length ? d.sessions.map((s) => `${describeUserAgent(s.userAgent)} (last used ${dateTime(s.updatedAt)})`).join("; ") : "None"}</dd>
        </dl>
      </section>

      <section className="card p-5" aria-labelledby="books-h">
        <h2 id="books-h" className="text-lg font-semibold">Books</h2>
        <p className="mb-4 mt-1 text-sm text-ink-soft">Purchases will appear here once payments exist. A grant gives a reader permanent access without a payment.</p>
        {d.entitlements.length ? (
          <ul className="mb-4 divide-y divide-line" data-testid="entitlements">
            {d.entitlements.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <div>
                  <p className={e.revokedAt ? "text-muted line-through" : "font-medium"}>{e.title}</p>
                  <p className="text-xs text-muted">
                    {e.source === "grant" ? "Granted" : "Purchased"} {dateOnly(e.createdAt)}
                    {e.revokedAt ? ` · revoked ${dateOnly(e.revokedAt)}` : ""}
                  </p>
                </div>
                <EntitlementToggle userId={user.id} entitlementId={e.id} revoked={Boolean(e.revokedAt)} title={e.title} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-sm text-muted">No books yet.</p>
        )}
        <GrantForm userId={user.id} books={grantable} />
      </section>

      <section className="card p-5" aria-labelledby="mem-h">
        <h2 id="mem-h" className="text-lg font-semibold">Memberships</h2>
        <p className="mb-4 mt-1 text-sm text-ink-soft">You can record a membership given outside the store (a gift or a review copy). No payment is taken and it won’t renew.</p>
        {d.subscriptions.length ? (
          <ul className="mb-4 divide-y divide-line" data-testid="memberships">
            {d.subscriptions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <div>
                  <p className="font-medium">
                    {s.plan} · <span className="capitalize">{s.status.replace("_", " ")}</span>
                  </p>
                  <p className="text-xs text-muted">
                    {s.provider === "manual" ? "Added by an admin" : `Via ${s.provider}`} · until {dateOnly(s.currentPeriodEnd)}
                  </p>
                </div>
                {s.provider === "manual" && (s.status === "active" || s.status === "trialing") ? <EndMembership userId={user.id} subscriptionId={s.id} /> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-sm text-muted">No memberships.</p>
        )}
        {plans.length ? <MembershipForm userId={user.id} plans={plans} defaultEnd={new Date(d.now.getTime() + 31 * 86_400_000).toISOString().slice(0, 10)} /> : <p className="text-sm text-muted">Create a plan on the Memberships page first.</p>}
      </section>
    </div>
  );
}
