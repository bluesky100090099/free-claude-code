"use client";

import { addMembershipAction, endMembershipAction, grantBookAction, setEntitlementAction } from "../../actions";
import { ActionForm, Field, FieldError } from "../../ui";

export function GrantForm({ userId, books }: { userId: string; books: { id: string; title: string; status: string }[] }) {
  return (
    <ActionForm action={grantBookAction} submit="Grant access" hidden={{ userId }} className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end" testId="grant-form" resetOnSuccess>
      <div>
        <label htmlFor="grant-book" className="mb-1 block text-sm font-medium">
          Book
        </label>
        <select id="grant-book" name="bookId" className="field" required defaultValue="">
          <option value="" disabled>
            Choose a book…
          </option>
          {books.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
              {b.status === "archived" ? " (archived)" : ""}
            </option>
          ))}
        </select>
        <FieldError name="bookId" />
      </div>
    </ActionForm>
  );
}

export function EntitlementToggle({ userId, entitlementId, revoked, title }: { userId: string; entitlementId: string; revoked: boolean; title: string }) {
  return (
    <ActionForm
      action={setEntitlementAction}
      submit={revoked ? "Restore" : "Revoke"}
      pendingLabel="Working…"
      variant={revoked ? "secondary" : "danger"}
      hidden={{ userId, entitlementId, revoke: revoked ? "0" : "1" }}
      confirm={revoked ? undefined : `Revoke access to “${title}”? The reader will only see the free preview.`}
      className="flex items-center gap-2"
    />
  );
}

export function MembershipForm({ userId, plans, defaultEnd }: { userId: string; plans: { id: string; name: string }[]; defaultEnd: string }) {
  return (
    <ActionForm action={addMembershipAction} submit="Add membership" hidden={{ userId }} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" testId="membership-form">
      <div>
        <label htmlFor="m-plan" className="mb-1 block text-sm font-medium">
          Plan
        </label>
        <select id="m-plan" name="planId" className="field" required defaultValue={plans[0]?.id ?? ""}>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <FieldError name="planId" />
      </div>
      <Field name="periodEnd" label="Ends on" type="date" defaultValue={defaultEnd} required />
    </ActionForm>
  );
}

export function EndMembership({ userId, subscriptionId }: { userId: string; subscriptionId: string }) {
  return <ActionForm action={endMembershipAction} submit="End now" pendingLabel="Ending…" variant="danger" hidden={{ userId, subscriptionId }} confirm="End this membership now?" className="flex items-center gap-2" />;
}
