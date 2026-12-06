"use client";

import { priceInputValue } from "@/lib/format";

import { changeBookStatusAction, deleteBookAction, saveBookGenresAction, saveBookMetadataAction } from "../../actions";
import { startTransition, useActionState } from "react";
import { ActionForm, Check, Field, Status } from "../../ui";

export type MetadataDefaults = {
  title: string;
  subtitle: string | null;
  slug: string;
  description: string;
  synopsis: string;
  language: string;
  publishedOn: string | null;
  pageCount: number | null;
  priceCents: number;
  currency: string;
  coverColor: string;
  coverAccent: string;
  allowOnlineReading: boolean;
  allowEpubDownload: boolean;
  allowPdfDownload: boolean;
  subscriptionEligible: boolean;
  purchasable: boolean;
  featured: boolean;
};

export function MetadataForm({ bookId, b, slugLocked }: { bookId: string; b: MetadataDefaults; slugLocked: boolean }) {
  return (
    <ActionForm action={saveBookMetadataAction} submit="Save details" hidden={{ bookId }} testId="metadata-form">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="title" label="Title" defaultValue={b.title} required maxLength={200} />
        <Field name="subtitle" label="Subtitle" defaultValue={b.subtitle} maxLength={200} />
        <Field name="slug" label="URL slug" defaultValue={b.slug} required maxLength={100} hint={slugLocked ? "Fixed once a book has been published, so links keep working." : `The book’s address: /books/${b.slug}`} />
        <Field name="language" label="Language code" defaultValue={b.language} required maxLength={20} hint="For example en, fr, ar or pt-BR." />
      </div>
      <Field name="description" label="Short description" defaultValue={b.description} multiline rows={2} maxLength={500} hint="Shown on book cards and in search results. Required to publish." />
      <Field name="synopsis" label="Synopsis" defaultValue={b.synopsis} multiline rows={6} maxLength={20000} hint="Shown on the book’s page. Separate paragraphs with a blank line." />
      <div className="grid gap-4 sm:grid-cols-4">
        <Field name="price" label="Price" defaultValue={priceInputValue(b.priceCents, b.currency)} inputMode="decimal" hint="0 makes the book free: anyone can read it in full online." />
        <Field name="currency" label="Currency" defaultValue={b.currency} maxLength={3} />
        <Field name="publishedOn" label="Publication date" type="date" defaultValue={b.publishedOn} />
        <Field name="pageCount" label="Print length (pages)" inputMode="numeric" defaultValue={b.pageCount} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="coverColor" label="Generated cover colour" type="color" defaultValue={b.coverColor} hint="Used when there’s no cover image, and for the 3D spine." />
        <Field name="coverAccent" label="Generated cover accent" type="color" defaultValue={b.coverAccent} />
      </div>
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">Availability</legend>
        <Check name="allowOnlineReading" label="Readable online" defaultChecked={b.allowOnlineReading} hint="Needed for the free preview and for readers who own the book." />
        <Check name="purchasable" label="Sold individually" defaultChecked={b.purchasable} />
        <Check name="subscriptionEligible" label="Included in memberships" defaultChecked={b.subscriptionEligible} />
        <Check name="featured" label="Featured in the library" defaultChecked={b.featured} />
        <Check name="allowEpubDownload" label="Owners may download the EPUB" defaultChecked={b.allowEpubDownload} hint="Readers who own the book, readers of a free book, and members whose plan allows downloads can download it." />
        <Check name="allowPdfDownload" label="Owners may download the PDF" defaultChecked={b.allowPdfDownload} />
      </fieldset>
    </ActionForm>
  );
}

const STATUS_BUTTONS = {
  draft: [["published", "Publish", "btn-primary"], ["archived", "Archive", "btn-secondary"]],
  published: [["draft", "Unpublish (back to draft)", "btn-secondary"], ["archived", "Archive", "btn-secondary"]],
  archived: [["published", "Publish again", "btn-primary"], ["draft", "Move to drafts", "btn-secondary"]],
} as const;

/** One form for every status change, so its result stays on screen after the buttons change. */
export type StatusImpact = { owners: number; members: number; pendingCheckouts: number };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function StatusButtons({ bookId, status, impact }: { bookId: string; status: "draft" | "published" | "archived"; impact?: StatusImpact }) {
  const [state, action, pending] = useActionState(changeBookStatusAction, null);
  const archiveWarning = impact
    ? [
        `${plural(impact.owners, "reader owns", "readers own")} this book and will keep reading and downloading it.`,
        impact.members ? `${plural(impact.members, "member reads", "members read")} it through a membership and will lose access.` : null,
        impact.pendingCheckouts ? `${plural(impact.pendingCheckouts, "checkout is", "checkouts are")} in progress; if paid, those buyers will own it.` : null,
      ].filter(Boolean)
    : [];
  return (
    <form
      className="grid gap-3"
      data-testid="status-form"
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        if (pending || !submitter) return;
        if (submitter.value === "archived" && !window.confirm(["Archive this book? It leaves the store.", ...archiveWarning].join("\n"))) return;
        const data = new FormData(e.currentTarget, submitter);
        startTransition(() => action(data));
      }}
    >
      <input type="hidden" name="bookId" value={bookId} />
      {impact && status !== "draft" ? (
        <div className="rounded-xl bg-parchment px-3 py-2 text-xs" data-testid="status-impact">
          <p className="font-semibold">Before you archive or unpublish</p>
          <ul className="mt-1 list-disc pl-4">
            {archiveWarning.map((w) => (
              <li key={w}>{w}</li>
            ))}
            <li>{impact.owners ? "It can’t go back to draft while readers own it: archive it instead." : "Back to draft hides it from everyone but admins."}</li>
          </ul>
        </div>
      ) : null}
      {STATUS_BUTTONS[status].map(([target, label, cls]) => (
        <button key={target} type="submit" name="status" value={target} className={`btn ${cls} min-h-10 py-1.5`} disabled={pending}>
          {label}
        </button>
      ))}
      {pending ? <p className="text-sm text-muted">Working…</p> : <Status state={state} />}
    </form>
  );
}

export function GenresForm({ bookId, genres, selected }: { bookId: string; genres: { id: string; name: string }[]; selected: string[] }) {
  return (
    <ActionForm action={saveBookGenresAction} submit="Save categories" hidden={{ bookId }} testId="genres-form">
      {genres.length === 0 ? <p className="text-sm text-muted">Create categories on the Categories page first.</p> : null}
      <fieldset className="flex flex-wrap gap-x-5 gap-y-2">
        <legend className="sr-only">Categories</legend>
        {genres.map((g) => (
          <label key={g.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="genreId" value={g.id} defaultChecked={selected.includes(g.id)} className="h-4 w-4 accent-[var(--brass)]" />
            {g.name}
          </label>
        ))}
      </fieldset>
    </ActionForm>
  );
}

export function DeleteDraftForm({ bookId }: { bookId: string }) {
  return (
    <ActionForm action={deleteBookAction} submit="Delete this draft" pendingLabel="Deleting…" variant="danger" hidden={{ bookId }} testId="delete-form">
      <Field name="confirm" label="Type “delete” to confirm" hint="Deletes the draft and its files permanently. Only possible for drafts nobody has bought or been given." />
    </ActionForm>
  );
}
