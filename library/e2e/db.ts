import { config } from "dotenv";
import { Pool } from "pg";

/**
 * Every browser test signs in from the same address, so the real sign-in rate limit
 * (10 a minute) trips across spec files. Tests that sign in a lot reset the counters of the
 * local dev database around themselves.
 */
export async function resetRateLimits() {
  config({ path: ".env.local", quiet: true });
  config({ quiet: true });
  const url = process.env.DATABASE_URL!;
  if (!["localhost", "127.0.0.1", "::1"].includes(new URL(url).hostname)) throw new Error("Browser tests only run against a local database.");
  const pool = new Pool({ connectionString: url });
  try {
    await pool.query("delete from auth_rate_limits");
    await pool.query("delete from rate_limits");
  } finally {
    await pool.end();
  }
}
