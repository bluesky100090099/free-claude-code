import { config as loadEnv } from "dotenv";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

loadEnv({ path: ".env.local", quiet: true });
loadEnv({ quiet: true });

const testDb = process.env.TEST_DATABASE_URL;

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws outside a React Server environment; tests run plain Node.
      "server-only": fileURLToPath(new URL("./tests/support/empty.ts", import.meta.url)),
      // Auth runs outside Next in tests; `nextCookies()` needs Next's request scope.
      "next/headers": fileURLToPath(new URL("./tests/support/next-headers.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    globalSetup: ["./tests/support/global-setup.ts"],
    // Integration tests run against a separate, disposable database and storage folder.
    env: {
      DATABASE_URL: testDb ?? "",
      STORAGE_DRIVER: "local",
      STORAGE_LOCAL_DIR: "./.test-storage",
      INTEGRATION: testDb ? "1" : "",
      EMAIL_DRIVER: "memory",
      APP_URL: "http://localhost:3000",
      BETTER_AUTH_URL: "http://localhost:3000",
      BETTER_AUTH_SECRET: "test-only-secret-not-used-anywhere-else-0123456789",
      // Local test payments. A fresh signing secret for every run; never a real credential.
      PAYMENTS_PROVIDER: "sandbox",
      SANDBOX_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
    },
    fileParallelism: false,
  },
});
