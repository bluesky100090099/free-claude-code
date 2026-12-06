import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests run against a production build (`npm run build` first) with the dev
 * database seeded by `npm run db:seed && npm run db:seed-files`.
 */
const PORT = Number(process.env.E2E_PORT ?? 3200);

/** Emails (confirmation, password reset) are written here by the `file` driver. */
export const E2E_EMAIL_DIR = "./.e2e-emails";

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "off",
    // WebGL in headless Chromium needs SwiftShader.
    launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 860 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      APP_URL: `http://localhost:${PORT}`,
      BETTER_AUTH_URL: `http://localhost:${PORT}`,
      EMAIL_DRIVER: "file",
      EMAIL_FILE_DIR: E2E_EMAIL_DIR,
      // The local payment sandbox (test checkout, no real money); a fresh secret each run.
      PAYMENTS_PROVIDERS: "sandbox",
      SANDBOX_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
    },
  },
});
