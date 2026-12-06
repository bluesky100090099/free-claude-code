import { randomBytes } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "dotenv";
import { Pool } from "pg";
import type { FullConfig } from "@playwright/test";
import { hashPassword } from "../src/server/auth/password";
import { secretFromUri, totp } from "../tests/support/totp";

/** Credentials of the throwaway administrator the browser tests sign in as (gitignored). */
export const E2E_ADMIN_FILE = "./.e2e-admin.json";
export const E2E_BOOK_PREFIX = "E2E ";

/**
 * Reset state the browser tests create in the dev database: accounts on the reserved
 * `.invalid` e2e domain, books whose titles start with "E2E ", and rate-limit counters
 * (all requests come from one address). Then provision a fresh e2e administrator with a
 * random password, the same way the provisioning command does (role change inside a
 * transaction that sets app.role_change). Refuses to run against a non-local database.
 */
export default async function globalSetup(cfg: FullConfig) {
  config({ path: ".env.local", quiet: true });
  config({ quiet: true });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  if (!["localhost", "127.0.0.1", "::1"].includes(new URL(url).hostname)) throw new Error("Browser tests only run against a local database.");
  const pool = new Pool({ connectionString: url });
  const storageDir = path.resolve(process.env.STORAGE_LOCAL_DIR ?? "./storage");
  try {
    const { rows: keys } = await pool.query<{ key: string }>(
      `select storage_key as key from book_files f join books b on b.id = f.book_id where b.title like $1
       union all select cover_key from books where title like $1 and cover_key is not null`,
      [`${E2E_BOOK_PREFIX}%`],
    );
    // Orders and memberships are kept when a user is deleted (accounting), so remove the
    // e2e ones explicitly.
    const e2eUsers = "select id from users where email like '%@e2e.invalid'";
    await pool.query(`delete from payment_events where order_id in (select id from orders where user_id in (${e2eUsers}))
      or subscription_id in (select id from subscriptions where user_id in (${e2eUsers}))`);
    await pool.query(`delete from entitlements where user_id in (${e2eUsers})`);
    await pool.query(`delete from orders where user_id in (${e2eUsers})`);
    await pool.query(`delete from subscriptions where user_id in (${e2eUsers})`);
    await pool.query("delete from users where email like '%@e2e.invalid'");
    await pool.query("delete from books where title like $1", [`${E2E_BOOK_PREFIX}%`]);
    for (const { key } of keys) {
      if (!/^[a-z0-9][a-z0-9/_.-]+$/.test(key) || key.includes("..")) continue;
      await rm(path.join(storageDir, path.dirname(key)), { recursive: true, force: true });
    }
    await pool.query("delete from auth_rate_limits");
    await pool.query("delete from rate_limits");

    const email = "admin@e2e.invalid";
    const password = randomBytes(18).toString("base64url");
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.role_change', 'allowed', true)");
      const { rows } = await client.query<{ id: string }>("insert into users (email, name, email_verified, role) values ($1, 'E2E Admin', true, 'admin') returning id", [email]);
      await client.query("insert into auth_accounts (account_id, provider_id, user_id, password) values ($1::text, 'credential', $2::uuid, $3)", [rows[0].id, rows[0].id, await hashPassword(password)]);
      await client.query("commit");
    } catch (e) {
      await client.query("rollback");
      throw e;
    } finally {
      client.release();
    }
    // Administrators must use two-step verification: enrol through the running app's real
    // endpoints, exactly as the security page does, and keep the TOTP secret for the tests.
    const totpSecret = await enrolTotp(String(cfg.projects[0].use.baseURL), email, password);
    await writeFile(E2E_ADMIN_FILE, JSON.stringify({ email, password, totpSecret }), { mode: 0o600 });
  } finally {
    await pool.end();
  }
  await rm("./.e2e-emails", { recursive: true, force: true });
}

async function enrolTotp(base: string, email: string, password: string): Promise<string> {
  const origin = new URL(base).origin;
  const post = async (p: string, body: unknown, cookie = "") => {
    const res = await fetch(`${origin}/api/auth${p}`, { method: "POST", headers: { "content-type": "application/json", origin, cookie }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${p} failed: ${res.status} ${await res.text()}`);
    const set = res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
    return { json: (await res.json()) as Record<string, unknown>, cookie: set.join("; ") || cookie };
  };
  const signIn = await post("/sign-in/email", { email, password });
  const enable = await post("/two-factor/enable", { password }, signIn.cookie);
  const secret = secretFromUri(String(enable.json.totpURI));
  await post("/two-factor/verify-totp", { code: totp(secret) }, signIn.cookie);
  return secret;
}
