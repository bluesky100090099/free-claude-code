import { listGenresWithCounts } from "@/server/admin/catalog";
import { requireAdminPage } from "@/server/admin/guard";
import { DeleteGenre, GenreForm } from "../contributors/Forms";

export const metadata = { title: "Categories" };

export default async function Categories() {
  await requireAdminPage("/admin/categories");
  const genres = await listGenresWithCounts();
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="font-display text-4xl">Categories</h1>
        <p className="mt-1 text-ink-soft">Categories group books in the store’s filters.</p>
      </div>
      <section className="card p-5" aria-labelledby="add-h">
        <h2 id="add-h" className="mb-3 text-lg font-semibold">Add a category</h2>
        <GenreForm />
      </section>
      <ul className="card divide-y divide-line">
        {genres.map((g) => (
          <li key={g.id} className="grid gap-2 p-4">
            <p className="text-sm text-muted">
              {g.books} book{g.books === 1 ? "" : "s"}
            </p>
            <GenreForm g={g} />
            {g.books === 0 ? <DeleteGenre id={g.id} name={g.name} /> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
