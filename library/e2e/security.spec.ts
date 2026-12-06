import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { totp } from "../tests/support/totp";
import { resetRateLimits } from "./db";

const PASSWORD = "lantern leaf reading room";

async function signUp(page: Page, prefix: string) {
  const email = `${prefix}-${Date.now()}@e2e.invalid`;
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Careful Reader");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByTestId("auth-notice")).toBeVisible();
  for (let i = 0; i < 50; i++) {
    for (const f of (await readdir("./.e2e-emails").catch(() => [] as string[])).sort().reverse()) {
      const m = JSON.parse(await readFile(path.join("./.e2e-emails", f), "utf8")) as { to: string; text: string };
      if (m.to === email) {
        await page.goto(m.text.match(/https?:\/\/\S+/)![0]);
        await expect(page).toHaveURL(/\/library/);
        return email;
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("No confirmation email");
}

async function signOut(page: Page) {
  await page.goto("/account");
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe("sign-in security", () => {
  test.beforeEach(async () => resetRateLimits());

  test("a reader turns on two-step verification, then signs in with a code and with a backup code", async ({ page }) => {
    const email = await signUp(page, "totp");
    await page.goto("/account/security");
    await expect(page.getByTestId("totp-status")).toContainText("off");
    await page.getByTestId("totp-enable").getByLabel("Confirm your password to set it up").fill(PASSWORD);
    await page.getByRole("button", { name: "Set up two-step verification" }).click();
    await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
    const secret = (await page.getByTestId("totp-secret").innerText()).replace(/\s+/g, "");
    expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
    // A wrong code is refused.
    await page.getByTestId("totp-confirm-code").fill(totp(secret, Date.now() + 5 * 60_000));
    await page.getByRole("button", { name: "Turn on", exact: true }).click();
    await expect(page.getByTestId("security-error")).toContainText("didn’t work");
    await page.getByTestId("totp-confirm-code").fill(totp(secret));
    await page.getByRole("button", { name: "Turn on", exact: true }).click();
    await expect(page.getByTestId("backup-codes").getByRole("listitem")).toHaveCount(10);
    const codes = (await page.getByTestId("backup-codes").getByRole("listitem").allInnerTexts()).map((c) => c.trim());
    expect(codes).toHaveLength(10);
    await expect(page.getByRole("button", { name: "Done" })).toBeDisabled();
    await page.getByLabel("I’ve saved these codes").check();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("totp-status")).toContainText("on");
    await expect(page.getByTestId("security-events")).toContainText("Authenticator app confirmed");

    await signOut(page);
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in\/verify/);
    // No session yet: the library still asks to sign in.
    const probe = await page.request.get("/api/auth/get-session");
    expect(await probe.json()).toBeNull();
    await page.getByTestId("two-factor-code").fill(totp(secret));
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(page).toHaveURL(/\/library/);

    await signOut(page);
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("button", { name: "Use a backup code instead" }).click();
    await page.getByTestId("two-factor-code").fill(codes[0]);
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(page).toHaveURL(/\/library/);
  });

  test("a reader adds a passkey (virtual authenticator with user verification) and signs in with it", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "virtual authenticators need Chromium's DevTools protocol");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    // A platform authenticator that checks the user (like Touch ID or Windows Hello). The
    // "biometric" check happens inside the authenticator; the site only sees the UV flag.
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });

    await signUp(page, "passkey");
    await page.goto("/account/security");
    await expect(page.getByTestId("passkey-empty")).toBeVisible();
    await page.getByLabel("Name (to recognise it later)").fill("Test laptop");
    await page.getByTestId("passkey-add").click();
    await expect(page.getByTestId("passkey-list")).toContainText("Test laptop");
    await expect(page.getByTestId("security-events")).toContainText("Passkey or security key added");

    await signOut(page);
    await page.goto("/sign-in");
    await page.getByTestId("passkey-sign-in").click();
    await expect(page).toHaveURL(/\/library/);
    await page.goto("/account/security");
    await expect(page.getByTestId("security-events")).toContainText("Signed in with a passkey");

    // Remove it again.
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Remove Test laptop" }).click();
    await expect(page.getByTestId("passkey-empty")).toBeVisible();
  });
});
