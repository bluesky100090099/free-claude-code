import { requireAdminPage } from "@/server/admin/guard";
import { getStoreSettings } from "@/server/settings/store";
import { StoreForm } from "./StoreForm";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireAdminPage("/admin/settings");
  const store = await getStoreSettings();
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
    </div>
  );
}
