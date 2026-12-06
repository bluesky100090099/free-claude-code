/**
 * Trusted administrator provisioning. This module is used ONLY by the command-line tool
 * (scripts/admin.ts) and by tests. No route, page or server action imports it (a test
 * checks this), so there is no web path that can grant or remove admin rights.
 *
 * Role changes run in a transaction that sets `app.role_change = 'allowed'` locally; the
 * database trigger `users_role_guard` rejects every other change to users.role.
 */
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as s from "@/server/db/schema";

type Db = NodePgDatabase<typeof s>;

export class ProvisioningError extends Error {}

export async function setUserRole(db: Db, opts: { email: string; role: "admin" | "reader"; actorLabel: string; allowLastAdminRemoval?: boolean }) {
  const email = opts.email.trim().toLowerCase();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.role_change', 'allowed', true)`);
    const [user] = await tx.select().from(s.users).where(sql`lower(${s.users.email}) = ${email}`).for("update");
    if (!user) throw new ProvisioningError(`No account with the email ${email}. The person must sign up first.`);
    if (opts.role === "admin" && !user.emailVerified) {
      throw new ProvisioningError(`${email} has not confirmed their email address yet. Ask them to open the confirmation link first.`);
    }
    if (user.role === opts.role) return { changed: false, user };
    if (opts.role === "reader" && !opts.allowLastAdminRemoval) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.users).where(sql`${s.users.role} = 'admin'`);
      if (n <= 1) throw new ProvisioningError("Refusing to remove the last administrator (use --allow-last to override).");
    }
    await tx.update(s.users).set({ role: opts.role }).where(sql`${s.users.id} = ${user.id}`);
    await tx.insert(s.adminAuditLog).values({
      actorLabel: opts.actorLabel,
      action: opts.role === "admin" ? "user.admin_granted" : "user.admin_revoked",
      targetType: "user",
      targetId: user.id,
      summary: `${opts.role === "admin" ? "Granted" : "Removed"} administrator rights for ${email}`,
      details: { email },
    });
    return { changed: true, user: { ...user, role: opts.role } };
  });
}

export async function listAdmins(db: Db) {
  return db.select({ email: s.users.email, name: s.users.name, createdAt: s.users.createdAt }).from(s.users).where(sql`${s.users.role} = 'admin'`);
}

/**
 * Account recovery for someone who has lost their authenticator, backup codes AND passkeys.
 * Run only by the operator from the command line, after checking the person's identity out
 * of band (see docs/SECURITY.md). It removes the second factors and signs out every session;
 * the person still needs their password (or a password-reset email) to get back in, so this
 * never grants access by itself. Administrators can only be reset with allowAdmin, and the
 * admin area stays locked to them until they enrol again.
 */
export async function resetSecondFactors(db: Db, opts: { email: string; actorLabel: string; allowAdmin?: boolean; removePasskeys?: boolean }) {
  const email = opts.email.trim().toLowerCase();
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(s.users).where(sql`lower(${s.users.email}) = ${email}`).for("update");
    if (!user) throw new ProvisioningError(`No account with the email ${email}.`);
    if (user.role === "admin" && !opts.allowAdmin) throw new ProvisioningError(`${email} is an administrator. Re-run with --admin if you have verified their identity.`);
    const tf = await tx.delete(s.twoFactors).where(sql`${s.twoFactors.userId} = ${user.id}`).returning({ id: s.twoFactors.id });
    const pk = opts.removePasskeys ? await tx.delete(s.passkeys).where(sql`${s.passkeys.userId} = ${user.id}`).returning({ id: s.passkeys.id }) : [];
    await tx.update(s.users).set({ twoFactorEnabled: false }).where(sql`${s.users.id} = ${user.id}`);
    const sessions = await tx.delete(s.authSessions).where(sql`${s.authSessions.userId} = ${user.id}`).returning({ id: s.authSessions.id });
    await tx.insert(s.securityEvents).values({ userId: user.id, type: "two_factor.reset_by_operator" });
    await tx.insert(s.adminAuditLog).values({
      actorLabel: opts.actorLabel,
      action: "user.second_factor_reset",
      targetType: "user",
      targetId: user.id,
      summary: `Reset two-step verification for ${email}`,
      details: { email, removedTwoFactor: tf.length > 0, removedPasskeys: pk.length, endedSessions: sessions.length },
    });
    return { user, removedTwoFactor: tf.length > 0, removedPasskeys: pk.length, endedSessions: sessions.length };
  });
}
