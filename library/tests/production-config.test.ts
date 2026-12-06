import { afterEach, describe, expect, it, vi } from "vitest";
import { assertProductionConfig, productionConfigProblems } from "@/server/config/production";

const good = {
  NODE_ENV: "production",
  APP_URL: "https://books.example.com",
  BETTER_AUTH_URL: "https://books.example.com",
  BETTER_AUTH_SECRET: "x".repeat(48),
  EMAIL_DRIVER: "resend",
  RESEND_API_KEY: "re_test_key",
  EMAIL_FROM: "Library <hello@books.example.com>",
  STORAGE_DRIVER: "s3",
  S3_BUCKET: "library-private",
};

describe("production configuration check", () => {
  it("accepts a complete production configuration", () => {
    expect(productionConfigProblems(good)).toEqual([]);
    expect(() => assertProductionConfig(good)).not.toThrow();
  });

  it("does not apply outside production, or to production builds on localhost", () => {
    expect(productionConfigProblems({ NODE_ENV: "development" })).toEqual([]);
    expect(productionConfigProblems({ NODE_ENV: "production", APP_URL: "http://localhost:3200", BETTER_AUTH_URL: "http://127.0.0.1:3200" })).toEqual([]);
  });

  it("treats a mix of local and public URLs as a real deployment", () => {
    const problems = productionConfigProblems({ ...good, BETTER_AUTH_URL: "http://localhost:3000" });
    expect(problems.join(" ")).toMatch(/https/);
  });

  it("requires the Resend driver, key and sender: development email drivers can't run", () => {
    for (const driver of ["log", "file", "memory", undefined]) {
      const p = productionConfigProblems({ ...good, EMAIL_DRIVER: driver });
      expect(p.join(" ")).toMatch(/EMAIL_DRIVER must be "resend"/);
    }
    expect(productionConfigProblems({ ...good, RESEND_API_KEY: undefined }).join(" ")).toMatch(/RESEND_API_KEY/);
    expect(productionConfigProblems({ ...good, EMAIL_FROM: "" }).join(" ")).toMatch(/EMAIL_FROM/);
  });

  it("requires https URLs and a long auth secret", () => {
    expect(productionConfigProblems({ ...good, APP_URL: "http://books.example.com", BETTER_AUTH_URL: "http://books.example.com" }).join(" ")).toMatch(/https/);
    expect(productionConfigProblems({ ...good, BETTER_AUTH_SECRET: "short" }).join(" ")).toMatch(/BETTER_AUTH_SECRET/);
    expect(productionConfigProblems({ ...good, APP_URL: undefined, BETTER_AUTH_URL: undefined }).join(" ")).toMatch(/https/);
  });

  it("requires durable private storage", () => {
    expect(productionConfigProblems({ ...good, STORAGE_DRIVER: undefined }).join(" ")).toMatch(/STORAGE_LOCAL_PERSISTENT/);
    expect(productionConfigProblems({ ...good, STORAGE_DRIVER: "local", STORAGE_LOCAL_PERSISTENT: "true" })).toEqual([]);
    expect(productionConfigProblems({ ...good, STORAGE_DRIVER: "local", STORAGE_LOCAL_PERSISTENT: "true", VERCEL: "1" }).join(" ")).toMatch(/Vercel/);
    expect(productionConfigProblems({ ...good, S3_BUCKET: "" }).join(" ")).toMatch(/S3_BUCKET/);
    expect(productionConfigProblems({ ...good, S3_ACCESS_KEY_ID: "x" }).join(" ")).toMatch(/both/);
    expect(productionConfigProblems({ ...good, S3_ENDPOINT: "http://minio:9000" }).join(" ")).toMatch(/https/);
    expect(productionConfigProblems({ ...good, STORAGE_DRIVER: "ftp" }).join(" ")).toMatch(/STORAGE_DRIVER/);
  });

  it("refuses a seeded admin password and NEXT_PUBLIC_ secrets", () => {
    expect(productionConfigProblems({ ...good, SEED_ADMIN_PASSWORD: "admin12345" }).join(" ")).toMatch(/SEED_ADMIN_PASSWORD/);
    expect(productionConfigProblems({ ...good, NEXT_PUBLIC_RESEND_API_KEY: "re_x" }).join(" ")).toMatch(/NEXT_PUBLIC_RESEND_API_KEY/);
  });

  it("names the missing settings without printing any values", () => {
    const env = { ...good, EMAIL_DRIVER: "log", BETTER_AUTH_SECRET: "tiny-secret-value", RESEND_API_KEY: undefined };
    let message = "";
    try {
      assertProductionConfig(env);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/Refusing to start/);
    expect(message).toMatch(/RESEND_API_KEY/);
    expect(message).not.toContain("tiny-secret-value");
  });
});

describe("email drivers on a real deployment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("refuse the log, file and memory drivers when NODE_ENV=production on a public URL", async () => {
    const { emailDriver } = await import("@/server/email");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "https://books.example.com");
    for (const d of ["log", "file", "memory"]) {
      vi.stubEnv("EMAIL_DRIVER", d);
      expect(() => emailDriver()).toThrow(/local development and tests only/);
    }
    vi.stubEnv("EMAIL_DRIVER", "resend");
    expect(emailDriver()).toBe("resend");
  });

  it("fail safely when Resend isn't configured or rejects a message, without exposing its contents", async () => {
    const { sendEmail } = await import("@/server/email");
    vi.stubEnv("EMAIL_DRIVER", "resend");
    vi.stubEnv("RESEND_API_KEY", "");
    const msg = { to: "a@example.com", subject: "Reset", text: "https://books.example.com/reset?token=SECRET-TOKEN" };
    await expect(sendEmail(msg)).rejects.toThrow(/RESEND_API_KEY and EMAIL_FROM must be set/);

    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("EMAIL_FROM", "hello@books.example.com");
    const fetchMock = vi.fn(async () => new Response("bad", { status: 422 }));
    vi.stubGlobal("fetch", fetchMock);
    const err = await sendEmail(msg).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("Resend rejected the message (422)");
    expect((err as Error).message).not.toContain("SECRET-TOKEN");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
