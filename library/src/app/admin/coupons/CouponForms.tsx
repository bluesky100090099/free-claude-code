"use client";

import { useState } from "react";
import { createCouponAction, setCouponActiveAction } from "../actions";
import { ActionForm, Check, Field, FieldError } from "../ui";

export function NewCouponForm({ books, defaultCurrency }: { books: { id: string; title: string }[]; defaultCurrency?: string | null }) {
  const [kind, setKind] = useState<"percent" | "amount">("percent");
  const [scope, setScope] = useState<"all_books" | "selected_books">("all_books");
  return (
    <ActionForm action={createCouponAction} submit="Create code" testId="new-coupon" resetOnSuccess>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="code" label="Code" required maxLength={32} placeholder="e.g. AUTUMN-READS" hint="Letters, digits and dashes. Readers type it at checkout; case doesn’t matter." />
        <Field name="description" label="Note for admins (optional)" maxLength={200} />
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Discount</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="kind" value="percent" checked={kind === "percent"} onChange={() => setKind("percent")} className="accent-[var(--brass)]" />
          A percentage off
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="kind" value="amount" checked={kind === "amount"} onChange={() => setKind("amount")} className="accent-[var(--brass)]" />
          A fixed amount off (books in one currency only)
        </label>
      </fieldset>
      {kind === "percent" ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field name="percent" label="Percent off" inputMode="numeric" required placeholder="1–90" />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field name="amount" label="Amount off" inputMode="decimal" required placeholder="e.g. 2.50" />
          <Field name="currency" label="Currency" maxLength={3} required defaultValue={defaultCurrency ?? ""} />
        </div>
      )}
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Applies to</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="scope" value="all_books" checked={scope === "all_books"} onChange={() => setScope("all_books")} className="accent-[var(--brass)]" />
          Every book sold individually
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="scope" value="selected_books" checked={scope === "selected_books"} onChange={() => setScope("selected_books")} className="accent-[var(--brass)]" />
          Only the books chosen below
        </label>
      </fieldset>
      {scope === "selected_books" ? (
        <div>
          <fieldset className="max-h-56 overflow-y-auto rounded-lg border border-line p-3">
            <legend className="sr-only">Books for this code</legend>
            {books.map((b) => (
              <label key={b.id} className="flex items-center gap-2 py-0.5 text-sm">
                <input type="checkbox" name="bookId" value={b.id} className="h-4 w-4 accent-[var(--brass)]" />
                {b.title}
              </label>
            ))}
          </fieldset>
          <FieldError name="bookIds" />
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field name="startsAt" label="Starts, UTC (optional)" type="datetime-local" />
        <Field name="endsAt" label="Ends, UTC (optional)" type="datetime-local" />
        <Field name="maxRedemptions" label="Total uses (optional)" inputMode="numeric" hint="Empty means no limit." />
      </div>
      <Check name="oncePerReader" label="Once per reader" defaultChecked hint="Each reader can buy with this code only once." />
      <p className="text-xs text-muted">
        Start and end times are read as UTC. A discount can never bring a book to zero: use a grant under Readers to give a book away. Membership prices aren’t discounted here.
      </p>
    </ActionForm>
  );
}

export function CouponToggle({ id, code, active }: { id: string; code: string; active: boolean }) {
  return (
    <ActionForm
      action={setCouponActiveAction}
      submit={active ? "Switch off" : "Switch on"}
      pendingLabel="Saving…"
      variant={active ? "danger" : "secondary"}
      hidden={{ couponId: id, active: active ? "0" : "1" }}
      confirm={active ? `Switch off ${code}? Readers won’t be able to use it; past orders are unaffected.` : undefined}
      className="flex items-center gap-2"
      testId={`coupon-toggle-${code}`}
    />
  );
}
