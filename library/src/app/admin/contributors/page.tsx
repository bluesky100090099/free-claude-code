import { listContributors } from "@/server/admin/catalog";
import { requireAdminPage } from "@/server/admin/guard";
import { ContributorForm, DeleteContributor } from "./Forms";

export const metadata = { title: "Contributors" };

export default async function Contributors() {
  await requireAdminPage("/admin/contributors");
  const people = await listContributors();
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="font-display text-4xl">Contributors</h1>
        <p className="mt-1 text-ink-soft">Authors, editors, translators, illustrators and narrators. Credit them on each book’s page.</p>
      </div>
      <section className="card p-5" aria-labelledby="add-h">
        <h2 id="add-h" className="mb-3 text-lg font-semibold">Add a contributor</h2>
        <ContributorForm />
      </section>
      <ul className="grid gap-4">
        {people.map((p) => (
          <li key={p.id} className="card p-5">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">{p.name}</h2>
              <span className="text-sm text-muted">
                Credited on {p.books} book{p.books === 1 ? "" : "s"}
              </span>
            </div>
            <ContributorForm c={p} />
            {p.books === 0 ? (
              <div className="mt-3 border-t border-line pt-3">
                <DeleteContributor id={p.id} name={p.name} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
