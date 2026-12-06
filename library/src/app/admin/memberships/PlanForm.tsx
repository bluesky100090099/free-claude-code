"use client";

import { priceInputValue } from "@/lib/format";

import { useState } from "react";
import { savePlanAction } from "../actions";
import { ActionForm, Check, Field } from "../ui";

type Plan = {
  id: string;
  name: string;
  slug: string;
  description: string;
  priceCents: number;
  currency: string;
  interval: "month" | "year";
  scope: "all_eligible" | "selected";
  includesNewReleases: boolean;
  allowsDownloads: boolean;
  active: boolean;
  bookIds: string[];
};

export function PlanForm({ plan, books, defaultCurrency }: { plan?: Plan; books: { id: string; title: string }[]; defaultCurrency?: string | null }) {
  const [scope, setScope] = useState(plan?.scope ?? "all_eligible");
  return (
    <ActionForm action={savePlanAction} submit={plan ? "Save plan" : "Create plan"} hidden={plan ? { id: plan.id } : undefined} testId={plan ? `plan-${plan.slug}` : "new-plan"} resetOnSuccess={!plan}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="name" label="Name" defaultValue={plan?.name} required maxLength={80} />
        <Field name="slug" label="Slug" defaultValue={plan?.slug} maxLength={60} />
      </div>
      <Field name="description" label="Description" defaultValue={plan?.description} multiline rows={2} maxLength={1000} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field name="price" label="Price shown to readers" defaultValue={plan ? priceInputValue(plan.priceCents, plan.currency) : ""} inputMode="decimal" required />
        <Field name="currency" label="Currency" defaultValue={plan?.currency ?? defaultCurrency ?? ""} maxLength={3} required placeholder="e.g. MAD, EUR, USD" />
        <div>
          <label htmlFor={`int-${plan?.id ?? "new"}`} className="mb-1 block text-sm font-medium">
            Billed
          </label>
          <select id={`int-${plan?.id ?? "new"}`} name="interval" defaultValue={plan?.interval ?? "month"} className="field">
            <option value="month">Monthly</option>
            <option value="year">Yearly</option>
          </select>
        </div>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Books included</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="scope" value="all_eligible" checked={scope === "all_eligible"} onChange={() => setScope("all_eligible")} className="accent-[var(--brass)]" />
          Every book marked “Included in memberships”
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="scope" value="selected" checked={scope === "selected"} onChange={() => setScope("selected")} className="accent-[var(--brass)]" />
          Only the books chosen below
        </label>
      </fieldset>
      {scope === "selected" ? (
        <fieldset className="max-h-56 overflow-y-auto rounded-lg border border-line p-3">
          <legend className="sr-only">Books in this plan</legend>
          {books.map((b) => (
            <label key={b.id} className="flex items-center gap-2 py-0.5 text-sm">
              <input type="checkbox" name="bookId" value={b.id} defaultChecked={plan?.bookIds.includes(b.id)} className="h-4 w-4 accent-[var(--brass)]" />
              {b.title}
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-3">
        <Check name="includesNewReleases" label="Add new releases automatically" defaultChecked={plan?.includesNewReleases ?? true} />
        <Check name="allowsDownloads" label="Members may download" defaultChecked={plan?.allowsDownloads ?? false} />
        <Check name="active" label="Offered to readers" defaultChecked={plan?.active ?? true} />
      </div>
    </ActionForm>
  );
}
