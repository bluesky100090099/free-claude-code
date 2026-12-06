import Link from "next/link";
import { requireAdminPage } from "@/server/admin/guard";
import { listUsers } from "@/server/admin/members";
import { dateTime } from "../format";

export const metadata = { title: "Readers" };

export default async function Users(props: PageProps<"/admin/users">) {
  await requireAdminPage("/admin/users");
  const sp = await props.searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const page = Number(sp.page) || 1;
  const { rows, total, pages } = await listUsers({ q, page });
  const link = (p: number) => `/admin/users?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`;
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">Readers</h1>
          <p className="mt-1 text-ink-soft">{total} account{total === 1 ? "" : "s"}. Administrator rights are managed only with the command-line tool.</p>
        </div>
        <form role="search" className="flex gap-2">
          <label htmlFor="user-q" className="sr-only">
            Search readers
          </label>
          <input id="user-q" name="q" type="search" defaultValue={q} placeholder="Name or email" className="field min-h-10 w-64 py-1.5" />
          <button className="btn btn-secondary min-h-10 py-1.5">Search</button>
        </form>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line text-ink-soft">
            <tr>
              <th className="px-4 py-3 font-medium">Reader</th>
              <th className="px-4 py-3 font-medium">Email</th>
              <th className="px-4 py-3 font-medium">Books</th>
              <th className="px-4 py-3 font-medium">Membership</th>
              <th className="px-4 py-3 font-medium">Joined</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((u) => (
              <tr key={u.id}>
                <td className="px-4 py-3">
                  <Link href={`/admin/users/${u.id}`} className="font-medium hover:underline">
                    {u.name || "—"}
                  </Link>
                  {u.role === "admin" ? <span className="ml-2 rounded-full bg-walnut/10 px-2 py-0.5 text-xs font-semibold">Admin</span> : null}
                </td>
                <td className="px-4 py-3">
                  {u.email}
                  {u.emailVerified ? null : <span className="ml-2 text-xs text-muted">(unconfirmed)</span>}
                </td>
                <td className="px-4 py-3">{u.books}</td>
                <td className="px-4 py-3">{u.member ? "Active" : "—"}</td>
                <td className="px-4 py-3 text-muted">{dateTime(u.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 ? (
        <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
          {page > 1 ? <Link href={link(page - 1)} className="hover:underline">← Previous</Link> : null}
          <span>
            Page {page} of {pages}
          </span>
          {page < pages ? <Link href={link(page + 1)} className="hover:underline">Next →</Link> : null}
        </nav>
      ) : null}
    </div>
  );
}
