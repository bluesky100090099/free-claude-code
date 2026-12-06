"use client";

import { deleteContributorAction, deleteGenreAction, saveContributorAction, saveGenreAction } from "../actions";
import { ActionForm, Field } from "../ui";

export function ContributorForm({ c }: { c?: { id: string; name: string; slug: string; bio: string | null } }) {
  return (
    <ActionForm action={saveContributorAction} submit={c ? "Save" : "Add contributor"} hidden={c ? { id: c.id } : undefined} testId={c ? `contributor-${c.slug}` : "new-contributor"} resetOnSuccess={!c}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="name" label="Name" defaultValue={c?.name} required maxLength={120} />
        <Field name="slug" label="Slug" defaultValue={c?.slug} maxLength={100} hint={c ? undefined : "Leave empty to make one from the name."} />
      </div>
      <Field name="bio" label="Biography" defaultValue={c?.bio} multiline rows={3} maxLength={5000} />
    </ActionForm>
  );
}

export function DeleteContributor({ id, name }: { id: string; name: string }) {
  return <ActionForm action={deleteContributorAction} submit={`Delete ${name}`} pendingLabel="Deleting…" variant="danger" hidden={{ id }} confirm={`Delete ${name}?`} className="grid gap-2" />;
}

export function GenreForm({ g }: { g?: { id: string; name: string; slug: string } }) {
  return (
    <ActionForm action={saveGenreAction} submit={g ? "Save" : "Add category"} hidden={g ? { id: g.id } : undefined} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" testId={g ? `genre-${g.slug}` : "new-genre"} resetOnSuccess={!g}>
      <Field name="name" label="Name" defaultValue={g?.name} required maxLength={60} />
      <Field name="slug" label="Slug" defaultValue={g?.slug} maxLength={100} />
    </ActionForm>
  );
}

export function DeleteGenre({ id, name }: { id: string; name: string }) {
  return <ActionForm action={deleteGenreAction} submit="Delete" pendingLabel="Deleting…" variant="danger" hidden={{ id }} confirm={`Delete the category ${name}?`} className="grid gap-2" />;
}
