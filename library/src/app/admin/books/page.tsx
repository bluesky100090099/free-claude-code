import Link from "next/link";
import { adminListBooks, type BookStatus } from "@/server/admin/books";
import { requireAdminPage } from "@/server/admin/guard";
import { formatPrice } from "@/lib/format";
import { dateTime, STATUS_STYLE } from "../format";
import { NewBookForm } from "./NewBookForm";

export const metadata = { title: "Books" };

const FILTERS: [string, string][] = [
  ["", "All"],
  ["draft", "Drafts"],
  ["published", "Published"],
  ["archived", "Archived"],
];

export default async function AdminBooks(props: PageProps<"/admin/books">) {
  await requireAdminPage("/admin/books");
  const sp = await props.searchParams;
  const status = (["draft", "published", "archived"].includes(String(sp.status)) ? sp.status : undefined) as BookStatus | undefined;
  const q = typeof sp.q === "string" ? sp.q : "";
  const rows = await adminListBooks({ status, q });
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">Books</h1>
          <p className="mt-1 text-ink-soft">Drafts are visible only here. Publishing puts a book in the store.</p>
        </div>
      </div>
      {sp.deleted ? (
        <p role="status" className="text-sm text-moss">
          The draft was deleted.
        </p>
      ) : null}
      <section className="card p-5" aria-labelledby="new-h">
        <h2 id="new-h" className="mb-3 text-lg font-semibold">New book</h2>
        <NewBookForm />
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Filter by status" className="flex flex-wrap gap-1">
          {FILTERS.map(([value, label]) => (
            <Link
              key={value}
              href={value ? `/admin/books?status=${value}` : "/admin/books"}
              aria-current={(status ?? "") === value ? "page" : undefined}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${(status ?? "") === value ? "bg-walnut text-paper" : "text-ink-soft hover:bg-parchment"}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <form className="ml-auto flex gap-2" role="search">
          {status ? <input type="hidden" name="status" value={status} /> : null}
          <label htmlFor="book-q" className="sr-only">
            Search books
          </label>
          <input id="book-q" name="q" type="search" defaultValue={q} placeholder="Title or slug" className="field min-h-10 w-56 py-1.5" />
          <button className="btn btn-secondary min-h-10 py-1.5">Search</button>
        </form>
      </div>
      {rows.length === 0 ? (
        <p className="text-ink-soft">No books match.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-ink-soft">
              <tr>
                <th className="px-4 py-3 font-medium">Title</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Files</th>
                <th className="px-4 py-3 font-medium">Price</th>
                <th className="px-4 py-3 font-medium">Last changed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-3">
                    <Link href={`/admin/books/${b.id}`} className="font-medium text-ink hover:underline">
                      {b.title}
                    </Link>
                    <p className="text-xs text-muted">{b.authors.join(", ") || "No author yet"}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLE[b.status]}`}>{b.status}</span>
                  </td>
                  <td className="px-4 py-3 uppercase">{b.formats.join(" · ") || <span className="normal-case text-muted">None</span>}</td>
                  <td className="px-4 py-3">{formatPrice(b.priceCents, b.currency)}</td>
                  <td className="px-4 py-3 text-muted">{dateTime(b.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
