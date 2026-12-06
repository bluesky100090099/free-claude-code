import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { logEvent } from "@/server/observability/log";

export const dynamic = "force-dynamic";

/**
 * Liveness/readiness for the host's health checks and an external uptime monitor.
 * Says only "ok" or "unavailable": no versions, hostnames or error details.
 */
export async function GET() {
  const headers = { "Cache-Control": "no-store", "Content-Type": "application/json" };
  try {
    await Promise.race([db.execute(sql`select 1`), new Promise((_, reject) => setTimeout(() => reject(new Error("database timeout")), 3000))]);
    return new Response(JSON.stringify({ status: "ok" }), { status: 200, headers });
  } catch (e) {
    logEvent("error", "health_check_failed", { error: e });
    return new Response(JSON.stringify({ status: "unavailable" }), { status: 503, headers });
  }
}
