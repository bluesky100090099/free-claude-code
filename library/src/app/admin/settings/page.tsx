import { requireAdminPage } from "@/server/admin/guard";
import { launchChecklist } from "@/server/admin/launch";
import { getStoreSettings } from "@/server/settings/store";
import { StoreForm } from "./StoreForm";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireAdminPage("/admin/settings");
  const [store, checklist] = await Promise.all([getStoreSettings(), launchChecklist()]);
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="font-display text-4xl">Settings</h1>
        <p className="mt-1 text-ink-soft">Store-wide choices. Prices are set on each book and on each membership plan.</p>
      </div>
      <section className="card p-5" aria-labelledby="store-h">
        <h2 id="store-h" className="mb-3 text-lg font-semibold">Store</h2>
        {store.defaultCurrency ? null : (
          <p role="status" className="mb-3 rounded-xl bg-parchment px-3 py-2 text-sm" data-testid="currency-not-chosen">
            No store currency has been chosen yet. Until you choose one, new books and plans start in USD as a placeholder.
          </p>
        )}
        <StoreForm defaultCurrency={store.defaultCurrency} />
      </section>
      <section className="card p-5" aria-labelledby="launch-h">
        <h2 id="launch-h" className="text-lg font-semibold">Before taking real payments</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Checked automatically where possible. Steps marked “You” can only be done by you or someone legally authorised. Passing every check here does not by itself mean
          the site is ready to launch.
        </p>
        <ul className="mt-4 divide-y divide-line/70" data-testid="launch-checklist">
          {checklist.map((i) => (
            <li key={i.id} className="flex gap-3 py-3" data-status={i.status} data-item={i.id}>
              <span
                className={`mt-0.5 inline-flex h-6 min-w-12 items-center justify-center rounded-full px-2 text-xs font-semibold ${i.status === "done" ? "bg-moss/15 text-moss" : i.status === "todo" ? "bg-ember/15 text-ember" : "bg-paper-deep text-ink-soft"}`}
              >
                {i.status === "done" ? "Done" : i.status === "todo" ? "To do" : "You"}
              </span>
              <div>
                <p className="font-medium text-ink">{i.label}</p>
                <p className="text-sm text-muted">{i.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
