import Link from "next/link";
import { recentAudit } from "@/server/admin/audit";
import { requireAdminPage } from "@/server/admin/guard";
import { dateTime } from "../format";

export const metadata = { title: "Activity log" };
const PAGE = 50;

export default async function Audit(props: PageProps<"/admin/audit">) {
  await requireAdminPage("/admin/audit");
  const sp = await props.searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const rows = await recentAudit({ limit: PAGE + 1, offset: (page - 1) * PAGE });
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="font-display text-4xl">Activity log</h1>
        <p className="mt-1 text-ink-soft">Every administrative change, newest first. Entries can’t be edited from the site. Role changes made with the provisioning command are recorded too.</p>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm" data-testid="audit-table">
          <thead className="border-b border-line text-ink-soft">
            <tr>
              <th className="px-4 py-3 font-medium">When</th>
              <th className="px-4 py-3 font-medium">Who</th>
              <th className="px-4 py-3 font-medium">What</th>
              <th className="px-4 py-3 font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.slice(0, PAGE).map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-4 py-3 text-muted">{dateTime(r.createdAt)}</td>
                <td className="px-4 py-3">{r.actorLabel}</td>
                <td className="px-4 py-3">
                  {r.targetType === "book" || r.targetType === "book_file" || r.targetType === "cover" ? (
                    <Link href={`/admin/books/${r.targetId}`} className="hover:underline">
                      {r.summary}
                    </Link>
                  ) : (
                    r.summary
                  )}
                </td>
                <td className="px-4 py-3 font-mono text-xs">{r.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav aria-label="Pages" className="flex gap-4 text-sm">
        {page > 1 ? <Link href={`/admin/audit?page=${page - 1}`} className="hover:underline">← Newer</Link> : null}
        {rows.length > PAGE ? <Link href={`/admin/audit?page=${page + 1}`} className="hover:underline">Older →</Link> : null}
      </nav>
    </div>
  );
}
