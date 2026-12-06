/**
 * Administrator provisioning: the only way to grant or remove admin rights.
 *
 *   npm run admin -- list
 *   npm run admin -- grant  owner@example.com
 *   npm run admin -- revoke someone@example.com [--allow-last]
 *   npm run admin -- reset-2fa reader@example.com [--passkeys] [--admin]
 *
 * The person must first create an account through the normal sign-up page and confirm
 * their email; no password is ever passed to or stored by this tool. It uses DATABASE_URL,
 * so only someone holding the database credentials can run it. For a database that isn't on
 * this machine you must also pass --host=<database host> to confirm the target.
 * Every change is written to the admin audit log.
 *
 * reset-2fa is the last-resort recovery for someone who has lost their authenticator app,
 * backup codes and passkeys. Verify who they are first (docs/SECURITY.md). It removes the
 * second factor (and with --passkeys their passkeys), signs out all their sessions and
 * emails them; they still need their password or a password-reset email to sign in.
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
config({ quiet: true });

import { userInfo } from "node:os";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as s from "../src/server/db/schema";
import { listAdmins, ProvisioningError, resetSecondFactors, setUserRole } from "../src/server/admin/provisioning";

const [command, email, ...flags] = process.argv.slice(2);
const url = process.env.DATABASE_URL;

function usage(): never {
  console.error("Usage: npm run admin -- list | grant <email> | revoke <email> [--allow-last] | reset-2fa <email> [--passkeys] [--admin]  [--host=<db host>]");
  process.exit(2);
}

async function main() {
  if (!url) throw new ProvisioningError("DATABASE_URL is not set.");
  const host = new URL(url).hostname;
  const local = ["localhost", "127.0.0.1", "::1"].includes(host);
  if (!local && !flags.includes(`--host=${host}`)) {
    throw new ProvisioningError(`DATABASE_URL points at ${host}. Re-run with --host=${host} to confirm this is the database you mean.`);
  }
  const pool = new Pool({ connectionString: url, max: 1 });
  const db = drizzle(pool, { schema: s, casing: "snake_case" });
  const actorLabel = `cli:${userInfo().username}`;
  try {
    if (command === "list") {
      const admins = await listAdmins(db);
      if (admins.length === 0) console.log("No administrators.");
      for (const a of admins) console.log(`${a.email}\t${a.name}`);
      return;
    }
    if (command === "reset-2fa" && email) {
      const r = await resetSecondFactors(db, { email, actorLabel, allowAdmin: flags.includes("--admin"), removePasskeys: flags.includes("--passkeys") });
      console.log(`Reset two-step verification for ${email}: authenticator ${r.removedTwoFactor ? "removed" : "was not set up"}, ${r.removedPasskeys} passkey(s) removed, ${r.endedSessions} session(s) ended.`);
      const { sendEmail } = await import("../src/server/email");
      await sendEmail({
        to: r.user.email,
        subject: "Your two-step verification was reset",
        text: `Hello ${r.user.name},\n\nAt your request, two-step verification on your Lantern & Leaf account was reset and all your sessions were signed out. Sign in with your password and turn it on again from Account → Sign-in and security.\n\nIf you didn't ask for this, reset your password now and contact us.\n`,
      });
      return;
    }
    if ((command !== "grant" && command !== "revoke") || !email) usage();
    const result = await setUserRole(db, { email, role: command === "grant" ? "admin" : "reader", actorLabel, allowLastAdminRemoval: flags.includes("--allow-last") });
    console.log(result.changed ? `${command === "grant" ? "Granted" : "Removed"} administrator rights for ${email}.` : `No change: ${email} is already ${result.user.role === "admin" ? "an administrator" : "a reader"}.`);
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e instanceof ProvisioningError ? e.message : e);
  process.exitCode = 1;
});
