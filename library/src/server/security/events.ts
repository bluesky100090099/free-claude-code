import "server-only";
import { desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { securityEvents } from "@/server/db/schema";

/** Kinds of account-security activity we record (never codes, secrets or keys). */
export const SECURITY_EVENT_LABELS = {
  "sign_in.password": "Signed in with password",
  "sign_in.second_factor": "Signed in with password and authenticator code",
  "sign_in.backup_code": "Signed in with a backup code",
  "sign_in.passkey": "Signed in with a passkey or security key",
  "two_factor.verified": "Authenticator app confirmed",
  "two_factor.disabled": "Two-step verification turned off",
  "backup_codes.regenerated": "New backup codes created",
  "passkey.added": "Passkey or security key added",
  "passkey.removed": "Passkey or security key removed",
  "password.changed": "Password changed",
  "password.reset": "Password reset by email",
  "two_factor.reset_by_operator": "Two-step verification reset by the site operator",
} as const;
export type SecurityEventType = keyof typeof SECURITY_EVENT_LABELS;

export async function recordSecurityEvent(userId: string, type: SecurityEventType, meta: { ip?: string | null; userAgent?: string | null } = {}) {
  try {
    await db.insert(securityEvents).values({ userId, type, ipAddress: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null });
  } catch (e) {
    // Never block sign-in or a security change because the log write failed.
    console.error("[security-event] write failed", (e as Error).message);
  }
}

export async function recentSecurityEvents(userId: string, limit = 20) {
  return db.select().from(securityEvents).where(eq(securityEvents.userId, userId)).orderBy(desc(securityEvents.createdAt)).limit(limit);
}

/** The account's passkeys and security keys: names and metadata only, never key material. */
export async function listPasskeys(userId: string) {
  const { passkeys } = await import("@/server/db/schema");
  return db
    .select({ id: passkeys.id, name: passkeys.name, deviceType: passkeys.deviceType, backedUp: passkeys.backedUp, transports: passkeys.transports, createdAt: passkeys.createdAt })
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(desc(passkeys.createdAt));
}
