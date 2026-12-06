"use client";

import { createBookAction } from "../actions";
import { ActionForm, Field } from "../ui";

export function NewBookForm() {
  return (
    <ActionForm action={createBookAction} submit="Create draft" pendingLabel="Creating…" className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start" testId="new-book-form">
      <Field name="title" label="Title of the new book" required maxLength={200} hint="The book starts as a private draft. You can change everything later." />
    </ActionForm>
  );
}
