import Link from "next/link";
import { notFound } from "next/navigation";
import { recentAudit } from "@/server/admin/audit";
import { adminGetBook, bookStatusImpact, describePreview, publishProblems } from "@/server/admin/books";
import { listContributors, listGenresWithCounts } from "@/server/admin/catalog";
import { requireAdminPage } from "@/server/admin/guard";
import { saveBookCreditsAction, saveBookPreviewAction } from "../../actions";
import { bytes, dateTime, STATUS_STYLE } from "../../format";
import { CreditsEditor, PreviewEditor, RemoveUpload, Uploader } from "../../ui";
import { DeleteDraftForm, GenresForm, MetadataForm, StatusButtons } from "./BookForms";

export async function generateMetadata(props: PageProps<"/admin/books/[bookId]">) {
  const { bookId } = await props.params;
  const found = await adminGetBook(bookId).catch(() => null);
  return { title: found ? `Edit: ${found.book.title}` : "Book" };
}

function Section({ id, title, children, description }: { id: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="card p-5">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {description ? <p className="mb-4 mt-1 text-sm text-ink-soft">{description}</p> : <div className="mb-4" />}
      {children}
    </section>
  );
}

export default async function EditBook(props: PageProps<"/admin/books/[bookId]">) {
  const { bookId } = await props.params;
  await requireAdminPage(`/admin/books/${bookId}`);
  const sp = await props.searchParams;
  const found = await adminGetBook(bookId);
  if (!found) notFound();
  const { book, files, manifests, credits, genreIds, entitlementCount } = found;
  const [people, genres, history] = await Promise.all([listContributors(), listGenresWithCounts(), recentAudit({ targetId: bookId, limit: 10 })]);
  const problems = publishProblems(book, files);
  const preview = describePreview({ mode: book.previewMode, percent: book.previewPercent, chapters: book.previewChapters, manual: book.previewManual ?? null }, manifests);
  const fileOf = (f: "epub" | "pdf") => files.find((x) => x.format === f);

  return (
    <div className="grid gap-6">
      <div>
        <Link href="/admin/books" className="text-sm text-ink-soft hover:underline">
          ← All books
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-4xl">{book.title}</h1>
          <span className={`rounded-full px-2.5 py-0.5 text-sm font-semibold capitalize ${STATUS_STYLE[book.status]}`} data-testid="book-status">
            {book.status}
          </span>
        </div>
        {sp.created ? (
          <p role="status" className="mt-2 text-sm text-moss">
            Draft created. Add details and a file, then publish when it’s ready.
          </p>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="grid gap-6">
          <Section id="details-h" title="Details">
            <MetadataForm
              bookId={book.id}
              slugLocked={book.status !== "draft"}
              b={{ ...book, publishedOn: book.publishedOn }}
            />
          </Section>

          <Section id="people-h" title="Contributors" description="Authors are listed in this order on the book’s page. Manage people on the Contributors page.">
            <CreditsEditor action={saveBookCreditsAction} bookId={book.id} people={people.map((p) => ({ id: p.id, name: p.name }))} initial={credits.map((c) => ({ contributorId: c.contributorId, role: c.role }))} />
          </Section>

          <Section id="genres-h" title="Categories">
            <GenresForm bookId={book.id} genres={genres.map((g) => ({ id: g.id, name: g.name }))} selected={genreIds} />
          </Section>

          <Section id="files-h" title="Book files" description="Files are checked with the same EPUB and PDF validation the reader uses, then stored privately. Readers never get a link to the original file.">
            <div className="grid gap-6 md:grid-cols-2">
              {(["epub", "pdf"] as const).map((fmt) => {
                const f = fileOf(fmt);
                return (
                  <div key={fmt} className="grid content-start gap-3" data-testid={`file-${fmt}`}>
                    <h3 className="font-semibold uppercase">{fmt}</h3>
                    {f ? (
                      <div className="text-sm">
                        <p className="font-medium">{f.originalFilename}</p>
                        <p className="text-muted">
                          {f.summary} · {bytes(f.sizeBytes)} · uploaded {dateTime(f.updatedAt)}
                        </p>
                        <RemoveUpload bookId={book.id} kind={fmt} label={`Remove the ${fmt.toUpperCase()}`} />
                      </div>
                    ) : (
                      <p className="text-sm text-muted">No {fmt.toUpperCase()} yet.</p>
                    )}
                    <Uploader
                      bookId={book.id}
                      kind={fmt}
                      label={f ? `Replace the ${fmt.toUpperCase()}` : `Upload an ${fmt.toUpperCase()}`}
                      accept={fmt === "epub" ? ".epub,application/epub+zip" : ".pdf,application/pdf"}
                      hint={fmt === "epub" ? "EPUB 2 or 3 without DRM, up to 100 MB." : "A PDF without a password or DRM, up to 100 MB."}
                    />
                  </div>
                );
              })}
            </div>
          </Section>

          <Section id="preview-h" title="Free preview" description="What visitors and readers without access can read. The server enforces this boundary on every request.">
            <div className="mb-4 rounded-lg bg-parchment/60 p-3 text-sm" data-testid="preview-summary">
              <p className="font-medium">Readers without access currently get:</p>
              {preview.epub ? <p>{preview.epub}</p> : null}
              {preview.pdf ? <p>{preview.pdf}</p> : null}
              {!preview.epub && !preview.pdf ? <p className="text-muted">Upload a file to see the result.</p> : null}
            </div>
            <PreviewEditor
              action={saveBookPreviewAction}
              bookId={book.id}
              initial={{ mode: book.previewMode, percent: book.previewPercent, chapters: book.previewChapters, manual: book.previewManual ?? null }}
              hasEpub={Boolean(manifests.epub)}
              hasPdf={Boolean(manifests.pdf)}
              epubSections={manifests.epub?.chapters.length ?? 0}
              pdfPages={manifests.pdf?.pageCount ?? 0}
            />
          </Section>
        </div>

        <aside className="grid content-start gap-6">
          <Section id="status-h" title="Status">
            {book.status !== "published" && problems.length ? (
              <div className="mb-4 text-sm" data-testid="publish-problems">
                <p className="font-medium">Before publishing:</p>
                <ul className="ml-5 list-disc text-ink-soft">
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <StatusButtons bookId={book.id} status={book.status} impact={await bookStatusImpact(book.id)} />
            <div className="mt-4 grid gap-1 text-sm">
              {files.length ? (
                <Link href={`/read/${book.slug}`} className="font-medium underline-offset-2 hover:underline">
                  Open in the reader{book.status === "published" ? "" : " (admin preview)"}
                </Link>
              ) : null}
              {book.status === "published" ? (
                <Link href={`/books/${book.slug}`} className="font-medium underline-offset-2 hover:underline">
                  View in the store
                </Link>
              ) : null}
              <p className="text-muted">{entitlementCount} access record{entitlementCount === 1 ? "" : "s"}</p>
            </div>
          </Section>

          <Section id="cover-h" title="Cover">
            {book.coverKey ? (
              <div className="mb-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- private admin route */}
                <img src={`/api/admin/books/${book.id}/cover?v=${book.updatedAt.getTime()}`} alt={`Cover of ${book.title}`} className="w-40 rounded shadow" />
                <RemoveUpload bookId={book.id} kind="cover" label="Remove the cover" />
              </div>
            ) : (
              <div className="mb-3 flex aspect-[2/3] w-32 items-center justify-center rounded p-2 text-center font-display text-sm" style={{ background: book.coverColor, color: book.coverAccent }}>
                {book.title}
              </div>
            )}
            <Uploader bookId={book.id} kind="cover" label={book.coverKey ? "Replace the cover" : "Upload a cover"} accept="image/png,image/jpeg,image/webp" hint="PNG, JPEG or WebP, up to 5 MB. Portrait 2:3 looks best." />
          </Section>

          <Section id="history-h" title="Recent changes">
            {history.length === 0 ? (
              <p className="text-sm text-muted">No recorded changes.</p>
            ) : (
              <ul className="grid gap-2 text-sm">
                {history.map((h) => (
                  <li key={h.id}>
                    <p>{h.summary}</p>
                    <p className="text-xs text-muted">
                      {h.actorLabel} · {dateTime(h.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {book.status === "draft" ? (
            <Section id="danger-h" title="Delete draft">
              <DeleteDraftForm bookId={book.id} />
            </Section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
