import "server-only";
import { headers } from "next/headers";
import { cache } from "react";
import { auth } from "./auth";

export type Viewer = {
  id: string;
  email: string;
  name: string;
  role: "reader" | "admin";
  emailVerified: boolean;
  hemisphere: "northern" | "southern" | null;
  sessionId: string;
  /** Two-step verification (authenticator app) is turned on for the account. */
  twoFactorEnabled: boolean;
  /** This session was created by passing a second factor (code, backup code or passkey). */
  secondFactor: boolean;
};

async function lookup(h: Headers): Promise<Viewer | null> {
  const result = await auth.api.getSession({ headers: h });
  if (!result) return null;
  const u = result.user as typeof result.user & { role?: string | null; hemisphere?: string | null; twoFactorEnabled?: boolean | null };
  const sess = result.session as typeof result.session & { secondFactorAt?: Date | string | null };
  // Unverified accounts cannot sign in, but never treat one as a viewer if it ever has a session.
  if (!u.emailVerified) return null;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role === "admin" ? "admin" : "reader",
    emailVerified: u.emailVerified,
    hemisphere: u.hemisphere === "northern" || u.hemisphere === "southern" ? u.hemisphere : null,
    sessionId: result.session.id,
    twoFactorEnabled: Boolean(u.twoFactorEnabled),
    secondFactor: Boolean(sess.secondFactorAt),
  };
}

/** One session lookup per server render. */
const currentFromNextHeaders = cache(async () => lookup(await headers()));

/**
 * The single server-side seam for "who is making this request".
 *
 * The answer comes only from the Better Auth session cookie, checked against the session
 * table. Never derive the viewer from query parameters, client-set headers or anything
 * stored in the browser. Route handlers pass their Request; Server Components and Server
 * Actions call it without arguments.
 */
export async function getCurrentUser(req?: Request): Promise<Viewer | null> {
  return req ? lookup(req.headers) : currentFromNextHeaders();
}

export async function getCurrentUserId(req?: Request): Promise<string | null> {
  return (await getCurrentUser(req))?.id ?? null;
}
