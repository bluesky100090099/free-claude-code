/**
 * LOCAL PREVIEW ONLY: prints the site address, the demo accounts and the administrator's
 * current two-step code. Exit code 2 while the site is still starting.
 *   node scripts/preview/show.mjs          everything
 *   node scripts/preview/show.mjs --code   only the current admin code
 */
import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

if (!existsSync("/data/.ready") || !existsSync("/data/accounts.json")) {
  console.log("The website is still starting...");
  process.exit(2);
}
const { reader, admin } = JSON.parse(readFileSync("/data/accounts.json", "utf8"));

// RFC 6238 (SHA-1, 6 digits, 30 s): the same codes an authenticator app shows.
function totp(secret) {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0;
  const key = [];
  for (const ch of secret.toUpperCase().replace(/=+$/, "")) {
    value = (value << 5) | abc.indexOf(ch);
    bits += 5;
    if (bits >= 8) { key.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac("sha1", Buffer.from(key)).update(msg).digest();
  const o = h[h.length - 1] & 0x0f;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}
const left = 30 - (Math.floor(Date.now() / 1000) % 30);

if (process.argv.includes("--code")) {
  console.log(`Admin two-step code: ${totp(admin.totpSecret)}   (valid for about ${left} more seconds)`);
  process.exit(0);
}
console.log(`
  Website:        http://localhost:3000

  Demo reader
    Email:        ${reader.email}
    Password:     ${reader.password}

  Demo administrator
    Email:        ${admin.email}
    Password:     ${admin.password}
    Two-step code right now: ${totp(admin.totpSecret)}   (valid for about ${left} more seconds;
                  get a fresh one any time with admin-code-windows.ps1)
    Or add this key to an authenticator app (Google Authenticator, Authy, ...):
                  ${admin.totpSecret}

  Payments are TEST ONLY: the checkout page offers "Simulate successful payment".
  No card details are ever asked for and no money moves.
`);
