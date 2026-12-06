"use client";

import { refundOrderAction } from "../../actions";
import { ActionForm, Field } from "../../ui";

export function RefundForm({ orderId }: { orderId: string }) {
  return (
    <ActionForm action={refundOrderAction} submit="Refund this order" pendingLabel="Refunding…" variant="danger" hidden={{ orderId }} testId="refund-form">
      <Field name="confirm" label="Type “refund” to confirm" />
    </ActionForm>
  );
}
