import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { resetRateLimits } from "./db";
import { E2E_ADMIN_FILE } from "./global-setup";

/*
 * Stage 7 with the local payment sandbox (enabled for the browser tests in
 * playwright.config.ts). No real payment happens and no card details are ever asked for.
 */

const PASSWORD = "lantern leaf reading room";
const BOOK = "the-lamplighters-almanac"; // 12.99, EPUB download allowed, in the membership
const BOOK_TITLE = "The Lamplighter's Almanac";

async function signUpReader(page: Page, tag: string) {
  const email = `${tag}-${Date.now()}@e2e.invalid`;
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Paying Reader");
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

/** The sandbox page is a clearly-labelled test with no card or other input fields. */
async function expectSandboxPage(page: Page) {
  await expect(page).toHaveURL(/\/checkout\/sandbox\//);
  await expect(page.getByTestId("sandbox-banner")).toContainText("Test checkout: no real payment");
  const checkout = page.locator("section[aria-labelledby=sbx-title]");
  await expect(checkout.locator("input:not([type=hidden]), select, textarea")).toHaveCount(0);
  await expect(page.locator('input[autocomplete^="cc-"], input[name*="card" i], input[name*="cvc" i]')).toHaveCount(0);
}

test.describe("sandbox commerce", () => {
  test.beforeEach(async () => resetRateLimits());

  test("buy a book, download it, and lose access after an admin refund", async ({ page, browser }) => {
    const email = await signUpReader(page, "buyer");

    // A failed test payment unlocks nothing.
    await page.goto(`/books/${BOOK}`);
    await expect(page.getByTestId("test-checkout-note")).toBeVisible();
    await page.getByTestId("buy-form").getByRole("button", { name: "Buy the ebook" }).click();
    await expectSandboxPage(page);
    await expect(page.getByTestId("sandbox-amount")).toHaveText("$12.99");
    await page.getByRole("button", { name: "Simulate failed payment" }).click();
    await expect(page.getByTestId("checkout-status")).toHaveText("The payment didn’t go through");
    await page.goto(`/books/${BOOK}`);
    await expect(page.getByTestId("buy-form")).toBeVisible();

    // A successful one is confirmed by the signed event, then the book is the reader's.
    await page.getByTestId("buy-form").getByRole("button", { name: "Buy the ebook" }).click();
    await expectSandboxPage(page);
    await page.getByRole("button", { name: "Simulate successful payment" }).click();
    await expect(page.getByTestId("checkout-status")).toHaveText("Payment confirmed");
    await page.goto("/library");
    await expect(page.getByTestId("owned-books")).toContainText(BOOK_TITLE);
    const link = page.getByTestId("download-list").getByRole("link", { name: "EPUB" });
    await expect(link).toBeVisible();
    const res = await page.request.get((await link.getAttribute("href"))!);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-disposition"]).toBe(`attachment; filename="${BOOK}.epub"`);
    expect(res.headers()["cache-control"]).toMatch(/no-store/);
    await page.goto("/account/purchases");
    await expect(page.getByTestId("purchase-history")).toContainText(BOOK_TITLE);
    await expect(page.getByTestId("download-history")).toContainText(BOOK_TITLE);

    // The admin sees the order and refunds it; the refund is confirmed and logged.
    const adminCtx = await browser.newContext();
    const admin = await adminCtx.newPage();
    const creds = JSON.parse(await readFile(E2E_ADMIN_FILE, "utf8")) as { email: string; password: string };
    await admin.goto("/sign-in");
    await admin.getByLabel("Email").fill(creds.email);
    await admin.getByLabel("Password", { exact: true }).fill(creds.password);
    await admin.getByRole("button", { name: "Sign in" }).click();
    await expect(admin).toHaveURL(/\/library/);
    await admin.goto("/admin/orders?status=paid");
    await admin.getByTestId("orders-table").getByRole("row").filter({ hasText: email }).getByRole("link").first().click();
    await expect(admin.getByTestId("order-status")).toContainText("paid");
    await expect(admin.getByTestId("order-downloads")).toContainText("1");
    await admin.getByTestId("refund-form").getByLabel("Type “refund” to confirm").fill("refund");
    await admin.getByTestId("refund-form").getByRole("button", { name: "Refund this order" }).click();
    // The page re-renders with the confirmed refund (the refund form is gone).
    await expect(admin.getByTestId("order-status")).toContainText("refunded");
    await expect(admin.getByTestId("refund-form")).toHaveCount(0);
    await expect(admin.getByTestId("payment-events")).toContainText("order.refunded");
    await admin.goto("/admin");
    await expect(admin.getByTestId("test-sales")).toContainText("not income");
    await adminCtx.close();

    // The reader can buy it again, but no longer reads or downloads it.
    expect((await page.request.get(res.url())).status()).toBe(403);
    await page.goto(`/books/${BOOK}`);
    await expect(page.getByTestId("buy-form")).toBeVisible();
    await page.goto("/library");
    await expect(page.getByTestId("owned-books")).toHaveCount(0);
  });

  test("join, renew and end a test membership", async ({ page }) => {
    await signUpReader(page, "member");
    await page.goto(`/books/${BOOK}`);
    await page.getByTestId("join-form").getByRole("button", { name: "Become a member" }).click();
    await expectSandboxPage(page);
    await page.getByRole("button", { name: "Simulate successful payment" }).click();
    await expect(page.getByTestId("checkout-status")).toHaveText("Your membership is active");

    await page.goto("/library");
    await expect(page.getByTestId("membership-status")).toContainText("Active");
    await expect(page.getByTestId("membership-books")).toContainText(BOOK_TITLE);
    const controls = page.getByTestId("sandbox-membership-controls");
    await controls.getByRole("button", { name: "Simulate renewal" }).click();
    await expect(controls.getByRole("status")).toBeVisible();
    const cancel = page.getByTestId("cancel-membership");
    await cancel.getByRole("button", { name: "Cancel at end of period" }).click();
    await expect(page.getByTestId("membership-status")).toContainText("won’t renew");
    await page.reload();
    await expect(page.getByTestId("membership-status")).toContainText("won’t renew");
    await page.getByTestId("sandbox-membership-controls").getByRole("button", { name: "Simulate period end" }).click();
    await expect(page.getByTestId("membership-status")).toContainText("Ended");
    await page.reload();
    await expect(page.getByTestId("membership-status")).toContainText("Ended");
    await expect(page.getByTestId("membership-books")).toHaveCount(0);
  });

  test("the sandbox page and webhook refuse what they shouldn't do", async ({ page, request }) => {
    // Unknown checkouts are 404; forged webhook calls are rejected.
    await signUpReader(page, "probe");
    expect((await page.goto("/checkout/sandbox/cs_sbx_00000000-0000-0000-0000-000000000000"))?.status()).toBe(404);
    const forged = await request.post("/api/payments/webhook/sandbox", { data: { id: "evt_x", created: 1, data: { type: "checkout.paid" } }, headers: { "sandbox-signature": "t=1,v1=00" } });
    expect(forged.status()).toBe(400);
    expect((await request.post("/api/payments/webhook/stripe", { data: {} })).status()).toBe(404);
  });
});
