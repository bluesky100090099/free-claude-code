"use client";

import { useRouter } from "next/navigation";
import { createContext, startTransition, useActionState, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { AdminActionState } from "./actions";

type Action = (prev: AdminActionState, form: FormData) => Promise<AdminActionState>;

const FormState = createContext<AdminActionState>(null);

export function Status({ state, testId }: { state: AdminActionState; testId?: string }) {
  if (!state) return null;
  return (
    <p role={state.ok ? "status" : "alert"} data-testid={testId} className={`text-sm ${state.ok ? "text-moss" : "text-danger"}`}>
      {state.message}
    </p>
  );
}

/** A form bound to a server action, showing its result and per-field messages. */
export function ActionForm({
  action,
  children,
  submit,
  pendingLabel = "Saving…",
  className = "grid gap-4",
  variant = "primary",
  hidden,
  confirm,
  testId,
  resetOnSuccess,
}: {
  action: Action;
  children?: ReactNode;
  submit: string;
  pendingLabel?: string;
  className?: string;
  variant?: "primary" | "secondary" | "danger";
  hidden?: Record<string, string>;
  confirm?: string;
  testId?: string;
  /** Clear the fields after a successful save (forms that add a new item). */
  resetOnSuccess?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && resetOnSuccess) formRef.current?.reset();
  }, [state, resetOnSuccess]);
  const btn = variant === "primary" ? "btn btn-primary" : variant === "danger" ? "btn border border-danger/60 text-danger hover:bg-danger/5" : "btn btn-secondary";
  return (
    <FormState.Provider value={state}>
      <form
        ref={formRef}
        className={className}
        data-testid={testId}
        noValidate={false}
        onSubmit={(e) => {
          // Submitted by hand rather than through <form action>, so React doesn't reset the
          // fields afterwards: after a validation error the administrator keeps their input.
          e.preventDefault();
          if (pending) return;
          if (confirm && !window.confirm(confirm)) return;
          const data = new FormData(e.currentTarget);
          startTransition(() => formAction(data));
        }}
      >
        {hidden ? Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />) : null}
        {children}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={`${btn} min-h-10 py-1.5`} disabled={pending}>
            {pending ? pendingLabel : submit}
          </button>
          <Status state={state} />
        </div>
      </form>
    </FormState.Provider>
  );
}

function useFieldError(name: string) {
  return useContext(FormState)?.fields?.[name];
}

export function FieldError({ name, id }: { name: string; id?: string }) {
  const error = useFieldError(name);
  if (!error) return null;
  return (
    <p id={id} className="mt-1 text-xs font-medium text-danger">
      {error}
    </p>
  );
}

export function Field({
  name,
  label,
  defaultValue,
  hint,
  type = "text",
  required,
  maxLength,
  placeholder,
  multiline,
  rows = 4,
  inputMode,
  min,
  max,
}: {
  name: string;
  label: string;
  defaultValue?: string | number | null;
  hint?: string;
  type?: string;
  required?: boolean;
  maxLength?: number;
  placeholder?: string;
  multiline?: boolean;
  rows?: number;
  inputMode?: "decimal" | "numeric" | "text";
  min?: number;
  max?: number;
}) {
  const id = useId();
  const error = useFieldError(name);
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  const common = {
    id,
    name,
    defaultValue: defaultValue ?? "",
    required,
    maxLength,
    placeholder,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": described,
    className: `field ${error ? "border-danger" : ""}`,
  };
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {multiline ? <textarea {...common} rows={rows} /> : <input {...common} type={type} inputMode={inputMode} min={min} max={max} />}
      {hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
          {hint}
        </p>
      ) : null}
      <FieldError name={name} id={`${id}-error`} />
    </div>
  );
}

export function Check({ name, label, defaultChecked, hint }: { name: string; label: string; defaultChecked?: boolean; hint?: string }) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <input id={id} type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-1 h-4 w-4 accent-[var(--brass)]" aria-describedby={hint ? `${id}-hint` : undefined} />
      <div>
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {hint ? (
          <p id={`${id}-hint`} className="text-xs text-muted">
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}

// ─── Uploads (route handlers, multipart) ───────────────────────────────────────────────────

export function Uploader({ bookId, kind, label, accept, hint }: { bookId: string; kind: "epub" | "pdf" | "cover"; label: string; accept: string; hint: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const url = kind === "cover" ? `/api/admin/books/${bookId}/cover` : `/api/admin/books/${bookId}/files?format=${kind}`;
  return (
    <form
      className="grid gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const file = input.current?.files?.[0];
        if (!file) return setMessage({ ok: false, text: "Choose a file first." });
        setBusy(true);
        setMessage(null);
        const body = new FormData();
        body.set("file", file);
        try {
          const res = await fetch(url, { method: "POST", body });
          const data = (await res.json().catch(() => ({}))) as { error?: string; summary?: string };
          if (!res.ok) setMessage({ ok: false, text: data.error ?? `Upload failed (${res.status}).` });
          else {
            setMessage({ ok: true, text: kind === "cover" ? "Cover uploaded." : `Uploaded: ${data.summary ?? "file accepted"}.` });
            if (input.current) input.current.value = "";
            router.refresh();
          }
        } catch {
          setMessage({ ok: false, text: "The upload didn’t reach the server. Check your connection and try again." });
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input id={id} ref={input} type="file" accept={accept} className="text-sm file:mr-3 file:rounded-full file:border file:border-line file:bg-parchment file:px-3 file:py-1.5" aria-describedby={`${id}-hint`} />
      <p id={`${id}-hint`} className="text-xs text-muted">
        {hint}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-secondary min-h-9 px-4 py-1 text-sm" disabled={busy}>
          {busy ? "Uploading and checking…" : "Upload"}
        </button>
        {message ? (
          <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-moss" : "text-danger"}`}>
            {message.text}
          </p>
        ) : null}
      </div>
    </form>
  );
}

export function RemoveUpload({ bookId, kind, label }: { bookId: string; kind: "epub" | "pdf" | "cover"; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = kind === "cover" ? `/api/admin/books/${bookId}/cover` : `/api/admin/books/${bookId}/files?format=${kind}`;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="rounded px-2 py-1 text-sm font-medium text-danger underline-offset-2 hover:underline disabled:opacity-50"
        disabled={busy}
        onClick={async () => {
          if (!window.confirm(`${label}?`)) return;
          setBusy(true);
          setError(null);
          const res = await fetch(url, { method: "DELETE" });
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setBusy(false);
          if (!res.ok) setError(data.error ?? `Couldn’t remove it (${res.status}).`);
          else router.refresh();
        }}
      >
        {busy ? "Removing…" : label}
      </button>
      {error ? (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}

// ─── Contributors on a book ────────────────────────────────────────────────────────────────

const ROLES = ["author", "editor", "translator", "illustrator", "narrator"] as const;

export function CreditsEditor({ action, bookId, people, initial }: { action: Action; bookId: string; people: { id: string; name: string }[]; initial: { contributorId: string; role: string }[] }) {
  const [rows, setRows] = useState(() => initial.map((r, i) => ({ ...r, key: i })));
  const [next, setNext] = useState(initial.length);
  const move = (i: number, d: number) =>
    setRows((r) => {
      const j = i + d;
      if (j < 0 || j >= r.length) return r;
      const c = [...r];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });
  return (
    <ActionForm action={action} submit="Save contributors" hidden={{ bookId }} testId="credits-form">
      {people.length === 0 ? <p className="text-sm text-muted">Add people on the Contributors page first.</p> : null}
      <ol className="grid gap-2">
        {rows.map((r, i) => (
          <li key={r.key} className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor={`c-${r.key}`}>
              Contributor {i + 1}
            </label>
            <select id={`c-${r.key}`} name="contributorId" defaultValue={r.contributorId} className="field min-h-10 w-auto flex-1 py-1.5">
              <option value="">Choose a person…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor={`r-${r.key}`}>
              Role of contributor {i + 1}
            </label>
            <select id={`r-${r.key}`} name="role" defaultValue={r.role} className="field min-h-10 w-40 py-1.5">
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {role[0].toUpperCase() + role.slice(1)}
                </option>
              ))}
            </select>
            <button type="button" className="rounded px-2 py-1 text-sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move contributor ${i + 1} up`}>
              ↑
            </button>
            <button type="button" className="rounded px-2 py-1 text-sm" onClick={() => move(i, 1)} disabled={i === rows.length - 1} aria-label={`Move contributor ${i + 1} down`}>
              ↓
            </button>
            <button type="button" className="rounded px-2 py-1 text-sm text-danger" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={`Remove contributor ${i + 1}`}>
              Remove
            </button>
          </li>
        ))}
      </ol>
      <div>
        <button
          type="button"
          className="btn btn-secondary min-h-9 px-3 py-1 text-sm"
          onClick={() => {
            setRows((rs) => [...rs, { contributorId: "", role: "author", key: next }]);
            setNext((n) => n + 1);
          }}
        >
          Add a contributor
        </button>
      </div>
    </ActionForm>
  );
}

// ─── Free preview ──────────────────────────────────────────────────────────────────────────

export function PreviewEditor({
  action,
  bookId,
  initial,
  hasEpub,
  hasPdf,
  epubSections,
  pdfPages,
}: {
  action: Action;
  bookId: string;
  initial: { mode: "percent" | "chapters" | "manual"; percent: number; chapters: number | null; manual: { chapterIndex?: number; blockIndex?: number; page?: number } | null };
  hasEpub: boolean;
  hasPdf: boolean;
  epubSections: number;
  pdfPages: number;
}) {
  const [mode, setMode] = useState(initial.mode);
  return (
    <ActionForm action={action} submit="Save preview" hidden={{ bookId }} testId="preview-form">
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Free preview ends…</legend>
        {(
          [
            ["percent", "After a share of the text"],
            ["chapters", "After a number of chapters"],
            ["manual", "At an exact place"],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="flex items-center gap-2 text-sm">
            <input type="radio" name="mode" value={value} checked={mode === value} onChange={() => setMode(value)} className="accent-[var(--brass)]" />
            {label}
          </label>
        ))}
      </fieldset>
      {mode === "percent" ? <Field name="percent" label="Percentage of the book (0–100)" type="number" min={0} max={100} defaultValue={initial.percent} hint="0 means no free preview; 100 makes the whole book free to read." /> : null}
      {mode === "chapters" ? (
        <Field
          name="chapters"
          label="Number of chapters"
          type="number"
          min={0}
          defaultValue={initial.chapters ?? 1}
          hint={hasEpub ? `EPUB sections are counted in reading order (this EPUB has ${epubSections}). PDFs use top-level bookmarks.` : "PDFs use top-level bookmarks; without bookmarks the percentage applies."}
        />
      ) : null}
      {mode === "manual" ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {hasEpub ? (
            <>
              <Field name="chapterNumber" label={`EPUB section (1–${epubSections})`} type="number" min={1} max={epubSections} defaultValue={initial.manual?.chapterIndex !== undefined ? initial.manual.chapterIndex + 1 : 1} />
              <Field name="blockIndex" label="Paragraphs of that section" type="number" min={0} defaultValue={initial.manual?.blockIndex ?? ""} hint="Leave empty to include the whole section." />
            </>
          ) : null}
          {hasPdf ? <Field name="page" label={`Last PDF page (0–${pdfPages})`} type="number" min={0} max={pdfPages} defaultValue={initial.manual?.page ?? 1} /> : null}
          {!hasEpub && !hasPdf ? <p className="text-sm text-muted sm:col-span-3">Upload a file first to choose an exact place.</p> : null}
        </div>
      ) : null}
    </ActionForm>
  );
}
