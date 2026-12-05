import { rm } from "node:fs/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

/** Bring the test database to the current schema. Skipped when TEST_DATABASE_URL is unset. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return;
  if (!/test/i.test(new URL(url).pathname)) throw new Error("TEST_DATABASE_URL must name a test database.");
  const pool = new Pool({ connectionString: url });
  try {
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  } finally {
    await pool.end();
  }
  return async () => {
    await rm("./.test-storage", { recursive: true, force: true });
  };
}
