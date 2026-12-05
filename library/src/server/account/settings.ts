import "server-only";
import { and, desc, eq, gt, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db/client";
import { authSessions, users } from "@/server/db/schema";

export const profileSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(80, "Use 80 characters or fewer."),
  hemisphere: z.enum(["northern", "southern", "auto"]),
});

export async function updateProfile(userId: string, input: z.infer<typeof profileSchema>) {
  await db
    .update(users)
    .set({ name: input.name, hemisphere: input.hemisphere === "auto" ? null : input.hemisphere })
    .where(eq(users.id, userId));
}

export type ActiveSession = { id: string; createdAt: string; updatedAt: string; userAgent: string | null; current: boolean };

export async function activeSessions(userId: string, currentSessionId: string): Promise<ActiveSession[]> {
  const rows = await db
    .select()
    .from(authSessions)
    .where(and(eq(authSessions.userId, userId), gt(authSessions.expiresAt, new Date())))
    .orderBy(desc(authSessions.updatedAt))
    .limit(50);
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    userAgent: r.userAgent,
    current: r.id === currentSessionId,
  }));
}

/** Sign out one of the reader's own sessions. The id is only honoured for its owner. */
export async function revokeSession(userId: string, sessionId: string) {
  await db.delete(authSessions).where(and(eq(authSessions.userId, userId), eq(authSessions.id, sessionId)));
}

export async function revokeOtherSessions(userId: string, currentSessionId: string) {
  await db.delete(authSessions).where(and(eq(authSessions.userId, userId), ne(authSessions.id, currentSessionId)));
}

/** A short, human description of a session's browser ("Firefox on macOS"). */
export function describeUserAgent(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}
