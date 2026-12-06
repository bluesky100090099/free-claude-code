import "server-only";
import { desc, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { adminAuditLog } from "@/server/db/schema";
import { clientIp } from "@/server/http/client-ip";
import type { Admin } from "./guard";

type Tx = Pick<typeof db, "insert">;

export type AuditEntry = {
  action: string;
  targetType: "book" | "book_file" | "cover" | "contributor" | "genre" | "user" | "entitlement" | "subscription" | "plan" | "order" | "settings" | "security" | "coupon";
  targetId?: string | null;
  summary: string;
  details?: Record<string, unknown>;
};

/** Record an administrative action. Pass the transaction so the log commits with the change. */
export async function audit(actor: Pick<Admin, "id" | "email">, entry: AuditEntry, opts: { tx?: Tx; ip?: string | null } = {}) {
  await (opts.tx ?? db).insert(adminAuditLog).values({
    actorId: actor.id,
    actorLabel: actor.email,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    summary: entry.summary.slice(0, 500),
    details: entry.details ?? {},
    ipAddress: opts.ip ?? null,
  });
}

/** The caller's address for the activity log, read the same trusted way as for rate limits. */
export function requestIp(req: Request): string | null {
  return clientIp(req.headers);
}

export async function recentAudit(opts: { limit?: number; offset?: number; targetType?: string; targetId?: string } = {}) {
  const where = [];
  if (opts.targetType) where.push(sql`${adminAuditLog.targetType} = ${opts.targetType}`);
  if (opts.targetId) where.push(sql`${adminAuditLog.targetId} = ${opts.targetId}`);
  return db
    .select()
    .from(adminAuditLog)
    .where(where.length ? sql.join(where, sql` and `) : undefined)
    .orderBy(desc(adminAuditLog.createdAt))
    .limit(Math.min(opts.limit ?? 50, 200))
    .offset(opts.offset ?? 0);
}
