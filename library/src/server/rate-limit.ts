import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { clientIp } from "@/server/http/client-ip";

/**
 * Fixed-window counter stored in Postgres, so limits hold across server instances.
 * Returns true when the request is allowed.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const rows = await db.execute<{ count: number }>(sql`
    insert into rate_limits (key, window_start, count) values (${key}, now(), 1)
    on conflict (key) do update set
      count = case when rate_limits.window_start < now() - make_interval(secs => ${windowSeconds}) then 1 else rate_limits.count + 1 end,
      window_start = case when rate_limits.window_start < now() - make_interval(secs => ${windowSeconds}) then now() else rate_limits.window_start end
    returning count`);
  if (Math.random() < 0.01) {
    void db.execute(sql`delete from rate_limits where window_start < now() - interval '1 day'`);
  }
  return Number(rows.rows[0]?.count ?? 0) <= limit;
}

/**
 * Client key for limits: the account when signed in, otherwise the client IP resolved by
 * CLIENT_IP_HEADER / TRUSTED_PROXIES (src/server/http/client-ip.ts). Requests whose address
 * can't be trusted share one "unknown" bucket, so forging headers can't buy extra attempts.
 */
export function clientKey(req: Request, userId: string | null): string {
  if (userId) return `u:${userId}`;
  return `ip:${clientIp(req.headers) ?? "unknown"}`;
}
