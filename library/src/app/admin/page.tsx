import Link from "next/link";
import { requireAdminPage } from "@/server/admin/guard";
import { libraryStats } from "@/server/admin/members";
import { bytes, dateTime } from "./format";

export const metadata = { title: "Overview" };

function Stat({ label, value, href, note }: { label: string; value: number | string; href?: string; note?: string }) {
  const body = (
    <>
      <p className="text-sm text-ink-soft">{label}</p>
      <p className="mt-1 font-display text-4xl text-ink">{value}</p>
      {note ? <p className="mt-1 text-xs text-muted">{note}</p> : null}
    </>
  );
  return href ? (
    <Link href={href} className="card block p-4 hover:border-brass">
      {body}
    </Link>
  ) : (
    <div className="card p-4">{body}</div>
  );
}

export default async function AdminOverview() {
  await requireAdminPage("/admin");
  const s = await libraryStats();
  return (
    <div className="grid gap-8">
      <div>
        <h1 className="font-display text-4xl">Overview</h1>
        <p className="mt-1 text-ink-soft">The library at a glance. Payments aren’t enabled yet, so there are no sales figures.</p>
      </div>
      <section aria-labelledby="books-h">
        <h2 id="books-h" className="mb-3 text-lg font-semibold">Books</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="book-stats">
          <Stat label="Published" value={s.books.published} href="/admin/books?status=published" />
          <Stat label="Drafts" value={s.books.draft} href="/admin/books?status=draft" />
          <Stat label="Archived" value={s.books.archived} href="/admin/books?status=archived" />
          <Stat label="Book files" value={s.files.epub + s.files.pdf} note={`${s.files.epub} EPUB · ${s.files.pdf} PDF · ${bytes(s.files.bytes)}`} />
        </div>
      </section>
      <section aria-labelledby="readers-h">
        <h2 id="readers-h" className="mb-3 text-lg font-semibold">Readers</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Accounts" value={s.users.total} href="/admin/users" note={`${s.users.verified} confirmed · ${s.users.newThisWeek} new this week`} />
          <Stat label="Live memberships" value={s.liveMembers} href="/admin/memberships" />
          <Stat label="Books owned" value={s.activeEntitlements} note={`${s.activeGrants} granted by an admin`} />
          <Stat label="Saved for later" value={s.savedBooks} note={`${s.users.admins} administrator${s.users.admins === 1 ? "" : "s"}`} />
        </div>
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="new-h" className="card p-5">
          <h2 id="new-h" className="mb-3 text-lg font-semibold">Newest readers</h2>
          {s.recentUsers.length === 0 ? (
            <p className="text-sm text-muted">No one has signed up yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {s.recentUsers.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <Link href={`/admin/users/${u.id}`} className="font-medium hover:underline">
                    {u.name || u.email}
                  </Link>
                  <span className="text-muted">
                    {u.emailVerified ? "" : "unconfirmed · "}
                    {dateTime(u.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="log-h" className="card p-5">
          <h2 id="log-h" className="mb-3 text-lg font-semibold">Recent admin activity</h2>
          {s.recentActions.length === 0 ? (
            <p className="text-sm text-muted">Nothing yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {s.recentActions.map((a) => (
                <li key={a.id} className="py-2 text-sm">
                  <p>{a.summary}</p>
                  <p className="text-xs text-muted">
                    {a.actorLabel} · {dateTime(a.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <Link href="/admin/audit" className="mt-3 inline-block text-sm font-medium underline-offset-2 hover:underline">
            Full activity log
          </Link>
        </section>
      </div>
    </div>
  );
}
