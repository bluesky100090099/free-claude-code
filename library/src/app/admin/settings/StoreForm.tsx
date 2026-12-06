"use client";

import { saveStoreSettingsAction } from "../actions";
import { ActionForm, Field } from "../ui";

export function StoreForm({ defaultCurrency }: { defaultCurrency: string | null }) {
  return (
    <ActionForm action={saveStoreSettingsAction} submit="Save settings" testId="store-settings">
      <Field
        name="defaultCurrency"
        label="Default currency"
        defaultValue={defaultCurrency ?? ""}
        maxLength={3}
        required
        placeholder="e.g. MAD, EUR, USD"
        hint="Three-letter ISO code used for new books and membership plans. Existing prices keep their own currency; change them on each book or plan. Check that your payment provider accepts the currency."
      />
    </ActionForm>
  );
}
