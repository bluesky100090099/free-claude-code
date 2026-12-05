"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/server/auth/viewer";
import { setSaved } from "@/server/account/library";
import { profileSchema, revokeOtherSessions, revokeSession, updateProfile } from "@/server/account/settings";

export type ActionState = { ok: boolean; message: string; saved?: boolean } | null;

const SIGNED_OUT: ActionState = { ok: false, message: "Your session has ended. Please sign in again." };

/*
 * Every action re-reads the session on the server; nothing the browser sends decides
 * whose data is changed. Next.js also rejects Server Action calls from other origins.
 */

export async function saveProfile(_prev: ActionState, form: FormData): Promise<ActionState> {
  const viewer = await getCurrentUser();
  if (!viewer) return SIGNED_OUT;
  const parsed = profileSchema.safeParse({ name: form.get("name"), hemisphere: form.get("hemisphere") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Please check the form." };
  await updateProfile(viewer.id, parsed.data);
  revalidatePath("/account");
  return { ok: true, message: "Saved." };
}

export async function signOutSession(_prev: ActionState, form: FormData): Promise<ActionState> {
  const viewer = await getCurrentUser();
  if (!viewer) return SIGNED_OUT;
  const id = String(form.get("sessionId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id) || id === viewer.sessionId) return { ok: false, message: "Use “Sign out” to end this session." };
  await revokeSession(viewer.id, id);
  revalidatePath("/account");
  return { ok: true, message: "That device has been signed out." };
}

export async function signOutOtherSessions(): Promise<ActionState> {
  const viewer = await getCurrentUser();
  if (!viewer) return SIGNED_OUT;
  await revokeOtherSessions(viewer.id, viewer.sessionId);
  revalidatePath("/account");
  return { ok: true, message: "All your other devices have been signed out." };
}

export async function toggleSaved(_prev: ActionState, form: FormData): Promise<ActionState> {
  const viewer = await getCurrentUser();
  if (!viewer) return SIGNED_OUT;
  const bookId = String(form.get("bookId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(bookId)) return { ok: false, message: "Unknown book." };
  const result = await setSaved(viewer.id, bookId, form.get("save") === "1");
  if (result === null) return { ok: false, message: "This book isn’t available." };
  revalidatePath("/library");
  return { ok: true, saved: result, message: result ? "Saved to your library." : "Removed from your library." };
}
