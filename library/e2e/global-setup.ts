import { rm } from "node:fs/promises";
import { config } from "dotenv";
import { Pool } from "pg";

/**
 * Reset state the browser tests create in the dev database: accounts on the reserved
 * `.invalid` e2e domain, and rate-limit counters (all requests come from one address).
 */
export default async function globalSetup() {
  config({ path: ".env.local", quiet: true });
  config({ quiet: true });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const pool = new Pool({ connectionString: url });
  try {
    await pool.query("delete from users where email like '%@e2e.invalid'");
    await pool.query("delete from auth_rate_limits");
    await pool.query("delete from rate_limits");
  } finally {
    await pool.end();
  }
  await rm("./.e2e-emails", { recursive: true, force: true });
}
