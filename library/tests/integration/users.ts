import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as s from "@/server/db/schema";

/**
 * Insert a user for a test. Administrators can only be created inside a transaction that
 * sets `app.role_change` (the users_role_guard trigger rejects anything else), exactly as
 * the provisioning command does.
 */
export async function insertUser(db: NodePgDatabase<typeof s>, email: string, role: "reader" | "admin" = "reader", emailVerified = true): Promise<string> {
  return db.transaction(async (tx) => {
    if (role !== "reader") await tx.execute(sql`select set_config('app.role_change', 'allowed', true)`);
    const [u] = await tx.insert(s.users).values({ email, name: email.split("@")[0], emailVerified, role }).returning({ id: s.users.id });
    return u.id;
  });
}
