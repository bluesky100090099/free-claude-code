import { afterEach, describe, expect, it, vi } from "vitest";
import { safeNextPath } from "@/lib/safe-redirect";
import { emailDriver, isLocalDeployment, sendEmail, sentEmails } from "@/server/email";
import { describeUserAgent, profileSchema } from "@/server/account/settings";

describe("safeNextPath", () => {
  it("keeps same-site paths", () => {
    expect(safeNextPath("/account")).toBe("/account");
    expect(safeNextPath("/books/a-book?format=pdf#x")).toBe("/books/a-book?format=pdf#x");
    expect(safeNextPath(["/library", "/evil"])).toBe("/library");
  });
  it.each([
    "https://evil.example/",
    "//evil.example/path",
    "/\\evil.example",
    "javascript:alert(1)",
    "account",
    "/api/auth/sign-out",
    "/\u0000x",
    "",
  ])("rejects %j", (v) => {
    expect(safeNextPath(v)).toBe("/library");
  });
  it("falls back when missing", () => {
    expect(safeNextPath(undefined, "/")).toBe("/");
  });
});

describe("email drivers", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("recognises local deployments", () => {
    expect(isLocalDeployment("http://localhost:3000")).toBe(true);
    expect(isLocalDeployment("http://127.0.0.1:3200")).toBe(true);
    expect(isLocalDeployment("https://books.example.com")).toBe(false);
    expect(isLocalDeployment("not a url")).toBe(false);
  });

  it("refuses development drivers on a real production deployment", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "https://books.example.com");
    for (const d of ["log", "file", "memory"]) {
      vi.stubEnv("EMAIL_DRIVER", d);
      expect(() => emailDriver()).toThrow(/development and tests only/);
    }
    vi.stubEnv("EMAIL_DRIVER", "resend");
    expect(emailDriver()).toBe("resend");
  });

  it("rejects unknown drivers", () => {
    vi.stubEnv("EMAIL_DRIVER", "carrier-pigeon");
    expect(() => emailDriver()).toThrow(/Unknown EMAIL_DRIVER/);
  });

  it("resend needs its key, and errors never include the message body", async () => {
    vi.stubEnv("EMAIL_DRIVER", "resend");
    vi.stubEnv("RESEND_API_KEY", "");
    await expect(sendEmail({ to: "a@b.invalid", subject: "s", text: "secret-link" })).rejects.toThrow(/RESEND_API_KEY/);

    vi.stubEnv("RESEND_API_KEY", "re_test_dummy");
    vi.stubEnv("EMAIL_FROM", "Test <no-reply@example.com>");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("bad", { status: 422 }));
    const err = await sendEmail({ to: "a@b.invalid", subject: "s", text: "https://site/reset/secret-token" }).catch((e: Error) => e);
    expect(String(err)).toMatch(/422/);
    expect(String(err)).not.toContain("secret-token");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer re_test_dummy");
    fetchMock.mockRestore();
  });

  it("memory driver captures messages", async () => {
    vi.stubEnv("EMAIL_DRIVER", "memory");
    sentEmails().length = 0;
    await sendEmail({ to: "x@y.invalid", subject: "Hi", text: "Body" });
    expect(sentEmails()).toEqual([{ to: "x@y.invalid", subject: "Hi", text: "Body" }]);
  });
});

describe("account settings validation", () => {
  it("validates profile input", () => {
    expect(profileSchema.safeParse({ name: "  Ada  ", hemisphere: "auto" }).data).toEqual({ name: "Ada", hemisphere: "auto" });
    expect(profileSchema.safeParse({ name: "", hemisphere: "auto" }).success).toBe(false);
    expect(profileSchema.safeParse({ name: "x".repeat(81), hemisphere: "auto" }).success).toBe(false);
    expect(profileSchema.safeParse({ name: "Ada", hemisphere: "east" }).success).toBe(false);
  });
  it("describes devices", () => {
    expect(describeUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15")).toBe("Safari on macOS");
    expect(describeUserAgent(null)).toBe("Unknown device");
  });
});
