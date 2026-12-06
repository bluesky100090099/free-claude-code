import "server-only";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser, type Viewer } from "@/server/auth/viewer";
import { json } from "@/server/content/http";
import { sameOrigin } from "@/server/http/same-origin";

/**
 * Administrator authorization. Every admin page, server action and route handler calls one
 * of these on the server, on every request: the admin layout and hidden links are never
 * relied on. The role is read from the database through the session on each call, so
 * removing someone's admin rights takes effect on their next request.
 */
export type Admin = Viewer & { role: "admin" };

const isAdmin = (v: Viewer | null): v is Admin => v?.role === "admin";

/**
 * Administrators must have two-step verification turned on AND be using a session that
 * passed it (authenticator code, backup code or passkey). A password alone never reaches
 * admin pages, actions or APIs.
 */
export const hasStrongAuth = (v: Viewer) => v.twoFactorEnabled && v.secondFactor;

/** Pages: signed-out visitors go to sign-in; signed-in non-admins get a plain 404. */
export async function requireAdminPage(path = "/admin"): Promise<Admin> {
  const viewer = await getCurrentUser();
  if (!viewer) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  if (!isAdmin(viewer)) notFound();
  if (!hasStrongAuth(viewer)) redirect(`/account/security?required=admin&next=${encodeURIComponent(path)}`);
  return viewer;
}

export class AdminDenied extends Error {
  constructor() {
    super("You don’t have permission to do that.");
  }
}

/** Server actions. Next.js also rejects cross-origin Server Action calls. */
export async function requireAdminAction(): Promise<Admin> {
  const viewer = await getCurrentUser();
  if (!isAdmin(viewer) || !hasStrongAuth(viewer)) throw new AdminDenied();
  return viewer;
}

/**
 * Route handlers. Returns the admin, or a Response to send: 401 signed out, 404 for
 * non-admins (the admin API's existence isn't confirmed), 403 for cross-site writes.
 */
export async function requireAdminRequest(req: Request, mutating: boolean): Promise<Admin | Response> {
  if (mutating && !sameOrigin(req)) return json({ error: "Cross-site request refused." }, { status: 403 });
  const viewer = await getCurrentUser(req);
  if (!viewer) return json({ error: "Sign in required." }, { status: 401 });
  if (!isAdmin(viewer)) return json({ error: "Not found" }, { status: 404 });
  if (!hasStrongAuth(viewer)) return json({ error: "Two-step verification required." }, { status: 403 });
  return viewer;
}
