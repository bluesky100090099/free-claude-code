/**
 * Turnstile on the auth endpoints, against a local stand-in for Cloudflare's siteverify
 * service (TURNSTILE_VERIFY_URL is honoured only outside production). The real Better Auth
 * handler and captcha plugin run unchanged.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { clientIp } from "@/server/http/client-ip";
import { turnstileConfig } from "@/server/security/captcha";

const enabled = process.env.INTEGRATION === "1";
const ORIGIN = "http://localhost:3000";

describe("client IP resolution", () => {
  const h = (v: Record<string, string>) => new Headers(v);
  it("trusts a single-value header and ignores a forged multi-hop chain without trusted proxies", () => {
    expect(clientIp(h({ "x-forwarded-for": "203.0.113.7" }), {})).toBe("203.0.113.7");
    expect(clientIp(h({ "x-forwarded-for": "1.2.3.4, 203.0.113.7" }), {})).toBeNull();
    expect(clientIp(h({ "x-forwarded-for": "not-an-ip" }), {})).toBeNull();
  });
  it("walks the chain from the right past trusted proxies", () => {
    const env = { TRUSTED_PROXIES: "10.0.0.0/8" };
    expect(clientIp(h({ "x-forwarded-for": "1.2.3.4, 203.0.113.7, 10.0.0.5" }), env)).toBe("203.0.113.7");
  });
  it("reads a configured edge header instead", () => {
    const env = { CLIENT_IP_HEADER: "cf-connecting-ip" };
    expect(clientIp(h({ "cf-connecting-ip": "198.51.100.9", "x-forwarded-for": "1.1.1.1" }), env)).toBe("198.51.100.9");
    expect(clientIp(h({ "x-forwarded-for": "1.1.1.1" }), env)).toBeNull();
  });
});

describe("Turnstile configuration", () => {
  it("is off unless both keys are set; the test verify URL is ignored in production", () => {
    expect(turnstileConfig({ TURNSTILE_SITE_KEY: "s" })).toBeNull();
    const dev = turnstileConfig({ TURNSTILE_SITE_KEY: "s", TURNSTILE_SECRET_KEY: "k", TURNSTILE_VERIFY_URL: "http://127.0.0.1:1/v", APP_URL: "https://books.example.com" });
    expect(dev).toMatchObject({ verifyUrl: "http://127.0.0.1:1/v", hostnames: ["books.example.com"] });
    expect(turnstileConfig({ NODE_ENV: "production", TURNSTILE_SITE_KEY: "s", TURNSTILE_SECRET_KEY: "k", TURNSTILE_VERIFY_URL: "http://evil" })?.verifyUrl).toBeUndefined();
  });
});

describe.skipIf(!enabled)("Turnstile on sign-up, sign-in and password reset", () => {
  let server: Server;
  const seen: { secret: string; response: string }[] = [];
  let auth: typeof import("@/server/auth/auth").auth;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const j = JSON.parse(body) as { secret: string; response: string };
        seen.push(j);
        const ok = j.secret === "test-secret" && j.response.startsWith("good");
        const hostname = j.response === "good-other-host" ? "evil.example" : "localhost";
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ success: ok, hostname, "error-codes": ok ? [] : ["invalid-input-response"] }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    vi.stubEnv("TURNSTILE_SITE_KEY", "test-site");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret");
    vi.stubEnv("TURNSTILE_VERIFY_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/siteverify`);
    vi.resetModules();
    ({ auth } = await import("@/server/auth/auth"));
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.resetModules();
    await new Promise((r) => server.close(r));
  });

  let n = 0;
  async function post(path: string, body: unknown, token?: string) {
    const headers = new Headers({ "x-forwarded-for": `10.9.0.${++n}`, origin: ORIGIN, "content-type": "application/json" });
    if (token) headers.set("x-captcha-response", token);
    return auth.handler(new Request(`${ORIGIN}/api/auth${path}`, { method: "POST", headers, body: JSON.stringify(body) }));
  }
  const signUp = { name: "Bot", email: `captcha-${Date.now()}@example.com`, password: "a-long-enough-password" };

  it("refuses requests without a token, before doing anything else", async () => {
    for (const [path, body] of [
      ["/sign-up/email", signUp],
      ["/sign-in/email", { email: signUp.email, password: signUp.password }],
      ["/request-password-reset", { email: signUp.email }],
    ] as const) {
      const res = await post(path, body);
      expect(res.status, path).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe("MISSING_RESPONSE");
    }
    expect(seen).toHaveLength(0);
  });

  it("refuses rejected tokens and tokens issued for another host", async () => {
    const bad = await post("/sign-in/email", { email: signUp.email, password: signUp.password }, "bad-token");
    expect(bad.status).toBe(403);
    expect(((await bad.json()) as { code: string }).code).toBe("VERIFICATION_FAILED");
    const other = await post("/sign-in/email", { email: signUp.email, password: signUp.password }, "good-other-host");
    expect(other.status).toBe(403);
  });

  it("lets a request with a valid token through to the normal handler", async () => {
    const res = await post("/sign-up/email", signUp, "good-1");
    expect(res.status).toBe(200);
    expect(seen.at(-1)).toMatchObject({ secret: "test-secret", response: "good-1" });
    // Wrong password with a valid token reaches the real sign-in check.
    const wrong = await post("/sign-in/email", { email: signUp.email, password: "not-the-password" }, "good-2");
    expect(wrong.status).toBe(401);
  });

  it("does not require a token for other endpoints (e.g. the session)", async () => {
    const res = await auth.handler(new Request(`${ORIGIN}/api/auth/get-session`, { headers: { "x-forwarded-for": "10.9.1.1" } }));
    expect(res.status).toBe(200);
  });
});
