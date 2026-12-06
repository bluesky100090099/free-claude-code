/**
 * Entry point of the LOCAL PREVIEW container (compose.preview.yml). On every start:
 *   1. load or create this installation's random secrets (kept in the /data volume),
 *   2. apply database migrations,
 *   3. first start only: load the sample catalogue and sample book files,
 *   4. start the website (production build) on port 3000,
 *   5. first start only: create the demo reader and demo administrator.
 * Never used in production: it relies on the local-only payment sandbox and sample data.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";

const DATA = "/data";
const SECRETS = `${DATA}/secrets.json`;
const SEEDED = `${DATA}/.seeded`;
const READY = `${DATA}/.ready`;
const ACCOUNTS = `${DATA}/accounts.json`;

const log = (msg) => console.log(`[preview] ${msg}`);

function secrets() {
  if (!existsSync(SECRETS)) {
    writeFileSync(SECRETS, JSON.stringify({ BETTER_AUTH_SECRET: randomBytes(32).toString("base64url"), SANDBOX_WEBHOOK_SECRET: randomBytes(32).toString("hex") }), { mode: 0o600 });
    log("Created this installation's secrets.");
  }
  return JSON.parse(readFileSync(SECRETS, "utf8"));
}

const env = { ...process.env, ...secrets() };
// Sample-data scripts refuse NODE_ENV=production; `next start` sets it for the server itself.
delete env.NODE_ENV;

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env, stdio: "inherit" });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} exited with ${code}`))));
  });
}

async function waitForHealth() {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch("http://127.0.0.1:3000/api/health")).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("The website didn't become healthy within 2 minutes.");
}

let server;
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => (server ? server.kill(sig) : process.exit(0)));

try {
  rmSync(READY, { force: true });
  log("Applying database migrations...");
  await run("npx", ["drizzle-kit", "migrate"]);
  if (!existsSync(SEEDED)) {
    log("First start: loading the sample catalogue and sample book files...");
    await run("npx", ["tsx", "scripts/seed.ts"]);
    await run("npx", ["tsx", "scripts/seed-files.ts"]);
    writeFileSync(SEEDED, new Date().toISOString());
  }
  log("Starting the website...");
  server = spawn("npx", ["next", "start", "-p", "3000", "-H", "0.0.0.0"], { env, stdio: "inherit" });
  server.on("exit", (code) => process.exit(code ?? 0));
  await waitForHealth();
  if (!existsSync(ACCOUNTS)) {
    log("First start: creating the demo accounts...");
    await run("npx", ["tsx", "scripts/preview/accounts.ts"]);
  }
  writeFileSync(READY, new Date().toISOString());
  log("Ready: open http://localhost:3000 on this computer.");
} catch (e) {
  console.error(`[preview] Startup failed: ${e.message}`);
  server?.kill("SIGTERM");
  process.exit(1);
}
