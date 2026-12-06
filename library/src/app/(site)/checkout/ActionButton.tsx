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
  choices,
  couponField = false,
}: {
  action: (state: CheckoutState, form: FormData) => Promise<CheckoutState>;
  fields: Record<string, string>;
  label: string;
  pendingLabel?: string;
  className?: string;
  testId?: string;
  /** Payment options; a choice is shown when there is more than one. */
  choices?: { id: string; label: string; methods: string }[];
  /** Offer an optional discount-code box (checked on the server at checkout). */
  couponField?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} data-testid={testId}>
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {choices && choices.length > 1 ? (
        <fieldset className="mb-3 grid gap-2" data-testid="payment-choice">
          <legend className="mb-1 text-sm font-medium">Pay with</legend>
          {choices.map((c, i) => (
            <label key={c.id} className="flex items-start gap-2 rounded-lg border border-line px-3 py-2 text-sm">
              <input type="radio" name="provider" value={c.id} defaultChecked={i === 0} className="mt-1" />
              <span>
                <span className="font-medium text-ink">{c.label}</span>
                <span className="block text-xs text-muted">{c.methods}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : choices?.length === 1 ? (
        <input type="hidden" name="provider" value={choices[0].id} />
      ) : null}
      {couponField ? (
        <details className="mb-3 text-sm" data-testid="coupon">
          <summary className="cursor-pointer text-muted">Have a discount code?</summary>
          <label className="mt-2 block">
            <span className="sr-only">Discount code</span>
            <input
              name="coupon"
              autoComplete="off"
              spellCheck={false}
              maxLength={32}
              placeholder="Discount code"
              className="field uppercase"
            />
          </label>
        </details>
      ) : null}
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
