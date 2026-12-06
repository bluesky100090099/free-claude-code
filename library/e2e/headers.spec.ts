import { expect, test } from "@playwright/test";

/** Security headers on real responses, and no CSP violations on the main pages. */
test.describe("security headers", () => {
  test("pages carry a nonce-based CSP and the other protective headers", async ({ request }) => {
    const a = await request.get("/");
    const b = await request.get("/");
    const csp = a.headers()["content-security-policy"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("'unsafe-inline' 'nonce"); // scripts: nonce, never unsafe-inline
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);
    expect(csp.match(/script-src[^;]*/)![0]).not.toContain("unsafe-inline");
    // A fresh nonce on every response.
    expect(b.headers()["content-security-policy"]).not.toBe(csp);
    expect(a.headers()["x-frame-options"]).toBe("DENY");
    expect(a.headers()["x-content-type-options"]).toBe("nosniff");
    expect(a.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(a.headers()["x-powered-by"]).toBeUndefined();
  });

  for (const path of ["/", "/store", "/sign-in", "/help/account-recovery"]) {
    test(`no CSP violations or script errors on ${path}`, async ({ page }) => {
      const errors: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text());
      });
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      expect(errors).toEqual([]);
    });
  }
});
