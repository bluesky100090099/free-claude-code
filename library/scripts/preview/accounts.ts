/**
 * LOCAL PREVIEW ONLY: creates a demo reader and a demo administrator with random passwords,
 * and turns on two-step verification for the administrator (required for the admin area)
 * through the running site's own endpoints. Credentials are written to /data/accounts.json
 * inside the preview volume and shown by show.mjs. Refuses to run against a non-local
 * database or a non-local site.
 */
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { Pool } from "pg";
import { hashPassword } from "../../src/server/auth/password";
import { secretFromUri, totp } from "../../tests/support/totp";

const SITE = "http://127.0.0.1:3000";
const ORIGIN = process.env.APP_URL ?? "http://localhost:3000";
const OUT = "/data/accounts.json";

const dbUrl = process.env.DATABASE_URL ?? "";
if (!["localhost", "127.0.0.1", "::1"].includes(new URL(dbUrl).hostname)) throw new Error("Demo accounts are only created in a local database.");
if (!["localhost", "127.0.0.1"].includes(new URL(ORIGIN).hostname)) throw new Error("Demo accounts are only created for a local site.");

// Readable random passwords: 4 groups of 5 letters/digits (about 100 bits).
const password = () => {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(20);
  return Array.from({ length: 4 }, (_, g) => Array.from({ length: 5 }, (_, i) => abc[bytes[g * 5 + i] % abc.length]).join("")).join("-");
};

const pool = new Pool({ connectionString: dbUrl });

async function createUser(email: string, name: string, pass: string, admin: boolean) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("delete from users where email = $1", [email]);
    // Roles can only change inside a transaction that declares it (database trigger users_role_guard).
    if (admin) await client.query("select set_config('app.role_change', 'allowed', true)");
    const { rows } = await client.query<{ id: string }>("insert into users (email, name, email_verified, role) values ($1, $2, true, $3) returning id", [email, name, admin ? "admin" : "reader"]);
    await client.query("insert into auth_accounts (account_id, provider_id, user_id, password) values ($1::text, 'credential', $2::uuid, $3)", [rows[0].id, rows[0].id, await hashPassword(pass)]);
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

async function post(path: string, body: unknown, cookie = "") {
  const res = await fetch(`${SITE}/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, cookie }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path} failed: ${res.status}`);
  const set = res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
  return { json: (await res.json()) as Record<string, unknown>, cookie: set.join("; ") || cookie };
}

async function main() {
  const reader = { email: "reader@lantern-preview.test", password: password() };
  const admin = { email: "admin@lantern-preview.test", password: password(), totpSecret: "" };

  await createUser(reader.email, "Demo Reader", reader.password, false);
  await createUser(admin.email, "Demo Admin", admin.password, true);
  const signIn = await post("/sign-in/email", { email: admin.email, password: admin.password });
  const enable = await post("/two-factor/enable", { password: admin.password }, signIn.cookie);
  admin.totpSecret = secretFromUri(String(enable.json.totpURI));
  await post("/two-factor/verify-totp", { code: totp(admin.totpSecret) }, signIn.cookie);
  await pool.query("delete from auth_rate_limits");
  await pool.end();
  await writeFile(OUT, JSON.stringify({ reader, admin }), { mode: 0o600 });
  console.log("[preview] Demo accounts created.");
}

main().catch(async (err) => {
  console.error(err);
  await pool.end().catch(() => {});
  process.exit(1);
});
