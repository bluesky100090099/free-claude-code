"use client";

import { useActionState, useId } from "react";
import { saveProfile, signOutOtherSessions, signOutSession, toggleSaved, type ActionState } from "./actions";

function Status({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-moss" : "text-danger"}`}>
      {state.message}
    </p>
  );
}

export function ProfileForm({ name, hemisphere }: { name: string; hemisphere: "northern" | "southern" | null }) {
  const [state, action, pending] = useActionState(saveProfile, null);
  const nameId = useId();
  const hemiId = useId();
  return (
    <form action={action} className="grid gap-4">
      <div>
        <label htmlFor={nameId} className="mb-1 block text-sm font-medium">Name</label>
        <input id={nameId} name="name" defaultValue={name} required maxLength={80} autoComplete="name" className="field" />
      </div>
      <div>
        <label htmlFor={hemiId} className="mb-1 block text-sm font-medium">Seasons follow</label>
        <select id={hemiId} name="hemisphere" defaultValue={hemisphere ?? "auto"} className="field">
          <option value="auto">My time zone (automatic)</option>
          <option value="northern">The northern hemisphere</option>
          <option value="southern">The southern hemisphere</option>
        </select>
        <p className="mt-1 text-xs text-muted">Used on every device where you haven’t picked a hemisphere in the season menu.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function SessionSignOut({ sessionId, label }: { sessionId: string; label: string }) {
  const [state, action, pending] = useActionState(signOutSession, null);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="sessionId" value={sessionId} />
      <button type="submit" className="btn btn-secondary min-h-9 px-3 py-1 text-sm" disabled={pending} aria-label={`Sign out ${label}`}>
        Sign out
      </button>
      <Status state={state} />
    </form>
  );
}

export function SignOutOthers({ hasOthers }: { hasOthers: boolean }) {
  const [state, action, pending] = useActionState(signOutOtherSessions, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <button type="submit" className="btn btn-secondary" disabled={pending || !hasOthers}>
        Sign out all other devices
      </button>
      <Status state={state} />
    </form>
  );
}

export function SaveBookButton({ bookId, saved }: { bookId: string; saved: boolean }) {
  const [state, action, pending] = useActionState(toggleSaved, null);
  const isSaved = state?.ok && state.saved !== undefined ? state.saved : saved;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="bookId" value={bookId} />
      <input type="hidden" name="save" value={isSaved ? "0" : "1"} />
      <button type="submit" className="btn btn-secondary" disabled={pending} aria-pressed={isSaved}>
        {isSaved ? "Saved to library" : "Save for later"}
      </button>
      <span className="sr-only" aria-live="polite">
        {state?.message}
      </span>
      {state && !state.ok ? <Status state={state} /> : null}
    </form>
  );
}
