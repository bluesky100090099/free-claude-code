"use client";

import { useActionState } from "react";
import type { CheckoutState } from "./actions";

/** A one-button form for a checkout step, with its error or confirmation shown inline. */
export function ActionButton({
  action,
  fields,
  label,
  pendingLabel = "One moment…",
  className = "btn btn-primary",
  testId,
}: {
  action: (state: CheckoutState, form: FormData) => Promise<CheckoutState>;
  fields: Record<string, string>;
  label: string;
  pendingLabel?: string;
  className?: string;
  testId?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} data-testid={testId}>
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" className={className} disabled={pending} aria-busy={pending}>
        {pending ? pendingLabel : label}
      </button>
      {state?.error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {state.error}
        </p>
      ) : null}
      {state?.message ? (
        <p role="status" className="mt-2 text-sm text-moss">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
