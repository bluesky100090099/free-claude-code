import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const EMAIL_DIR = "./.e2e-emails";
const PASSWORD = "lantern leaf reading room";
const EPUB_BOOK = "the-lamplighters-almanac";

/** The newest email sent to an address by the `file` driver (waits for it to appear). */
async function emailTo(to: string, subject: RegExp): Promise<{ subject: string; text: string }> {
  for (let i = 0; i < 50; i++) {
    const files = (await readdir(EMAIL_DIR).catch(() => [] as string[])).sort().reverse();
    for (const f of files) {
      const m = JSON.parse(await readFile(path.join(EMAIL_DIR, f), "utf8")) as { to: string; subject: string; text: string };
      if (m.to === to && subject.test(m.subject)) return m;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No email to ${to} matching ${subject}`);
}
const linkIn = (text: string) => text.match(/https?:\/\/\S+/)![0];
const uniqueEmail = (tag: string) => `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.invalid`;

async function signUpAndConfirm(page: Page, email: string, name = "Ada Reader") {
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByTestId("auth-notice")).toContainText("Check your email");
  const mail = await emailTo(email, /confirm/i);
  await page.goto(linkIn(mail.text));
  await expect(page).toHaveURL(/\/library\?welcome=1/);
}

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.describe("accounts", () => {
  test("register, confirm email, sign out and sign back in @mobile", async ({ page }) => {
    const email = uniqueEmail("signup");
    await signUpAndConfirm(page, email);
    await expect(page.getByRole("heading", { level: 1, name: "My library" })).toBeVisible();
    await expect(page.getByText("Your email is confirmed")).toBeVisible();

    const cookies = await page.context().cookies();
    const session = cookies.find((c) => c.name === "ll.session_token");
    expect(session?.httpOnly).toBe(true);
    expect(session?.sameSite).toBe("Lax");

    await page.goto("/account");
    await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();

    // Signed out: private pages send you to sign in, and come back afterwards.
    await page.goto("/account");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount|\/sign-in\?next=\/account/);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByRole("heading", { name: "Account settings" })).toBeVisible();
  });

  test("wrong passwords and unconfirmed accounts are refused with clear messages", async ({ page }) => {
    const email = uniqueEmail("refused");
    await signUpAndConfirm(page, email);
    await page.context().clearCookies();

    await signIn(page, email, "definitely not it");
    await expect(page.getByTestId("auth-error")).toHaveText("That email and password don’t match an account.");
    await expect(page).toHaveURL(/\/sign-in/);

    // A brand-new, unconfirmed account can't sign in yet.
    const pending = uniqueEmail("pending");
    await page.goto("/sign-up");
    await page.getByLabel("Name").fill("Pending");
    await page.getByLabel("Email").fill(pending);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByTestId("auth-notice")).toBeVisible();
    await signIn(page, pending);
    await expect(page.getByTestId("auth-error")).toContainText("confirm your email");
  });

  test("password reset by email signs out other sessions", async ({ page, browser }) => {
    const email = uniqueEmail("reset");
    await signUpAndConfirm(page, email);

    // A second device stays signed in until the reset.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, email);
    await expect(otherPage).toHaveURL(/\/library/);

    await page.context().clearCookies();
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByTestId("auth-notice")).toContainText("If an account exists");

    const mail = await emailTo(email, /reset/i);
    await page.goto(linkIn(mail.text));
    await expect(page).toHaveURL(/\/reset-password\?token=/);
    await page.getByLabel("New password", { exact: true }).fill("a fresh new passphrase");
    await page.getByLabel("Confirm new password").fill("a fresh new passphrase");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByTestId("auth-notice")).toContainText("Password changed");

    // The other device was signed out.
    await otherPage.goto("/account");
    await expect(otherPage).toHaveURL(/\/sign-in/);
    await other.close();

    await signIn(page, email, PASSWORD);
    await expect(page.getByTestId("auth-error")).toBeVisible();
    await signIn(page, email, "a fresh new passphrase");
    await expect(page).toHaveURL(/\/library/);

    // The link only works once: opening it again offers a new link instead of a form.
    await page.goto(linkIn(mail.text));
    await expect(page.getByText("This reset link is invalid or has expired.")).toBeVisible();
    await expect(page.getByLabel("New password", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Request a new link" })).toBeVisible();
  });

  test("forgot-password doesn't reveal whether an account exists", async ({ page }) => {
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(uniqueEmail("ghost"));
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByTestId("auth-notice")).toContainText("If an account exists");
  });

  test("account settings: profile, sessions, and saved books", async ({ page, browser }) => {
    const email = uniqueEmail("settings");
    await signUpAndConfirm(page, email, "Grace Hopper");
    await page.goto("/account");
    await expect(page.getByRole("link", { name: "Account settings for Grace Hopper" })).toBeVisible();
    await page.getByLabel("Name").fill("Grace B. Hopper");
    await page.getByLabel("Seasons follow").selectOption("southern");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Name")).toHaveValue("Grace B. Hopper");
    await expect(page.getByLabel("Seasons follow")).toHaveValue("southern");
    // The seasonal environment uses the account's hemisphere on this device.
    await page.getByRole("button", { name: /environment settings/ }).click();
    await expect(page.getByLabel("Your hemisphere")).toHaveValue("southern");
    await page.keyboard.press("Escape");

    // Sign in elsewhere, then sign that device out from here.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, email);
    await expect(otherPage).toHaveURL(/\/library/);
    await page.reload();
    await expect(page.getByTestId("session-list").getByRole("listitem")).toHaveCount(2);
    await page.getByRole("button", { name: "Sign out all other devices" }).click();
    await expect(page.getByRole("status").filter({ hasText: "other devices have been signed out" })).toBeVisible();
    await otherPage.goto("/library");
    await expect(otherPage).toHaveURL(/\/sign-in/);
    await other.close();

    // Save a book and find it in the library.
    await page.goto(`/books/${EPUB_BOOK}`);
    await page.getByRole("button", { name: "Save for later" }).click();
    await expect(page.getByRole("button", { name: "Saved to library" })).toHaveAttribute("aria-pressed", "true");
    await page.goto("/library");
    const saved = page.locator("section", { has: page.getByRole("heading", { name: "Saved for later" }) });
    await expect(saved.getByRole("link", { name: /Lamplighter.s Almanac/ })).toBeVisible();
  });

  test("signed-in readers keep bookmarks and position in their account", async ({ page, browser }) => {
    const email = uniqueEmail("reader");
    await signUpAndConfirm(page, email);
    await page.goto(`/read/${EPUB_BOOK}`);
    await expect(page.locator(".readium-navigator-iframe").first()).toBeVisible({ timeout: 20_000 });
    const saved = page.waitForResponse((r) => r.url().includes("/api/me/bookmarks/") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Bookmark this page" }).click();
    expect((await saved).status()).toBe(201);
    await expect(page.getByRole("button", { name: "Remove bookmark from this page" })).toBeVisible();

    // Turning the page saves the position to the account (debounced).
    const progressSaved = page.waitForResponse((r) => r.url().includes("/api/me/progress/") && r.request().method() === "PUT", { timeout: 10_000 });
    await page.keyboard.press("ArrowRight");
    const put = await progressSaved;
    expect(put.status()).toBe(200);
    const progressUrl = new URL(put.url()).pathname;

    // Another browser (no shared local storage) sees the bookmark after signing in.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, email);
    await expect(otherPage).toHaveURL(/\/library/);
    await otherPage.goto(`/read/${EPUB_BOOK}`);
    await otherPage.getByRole("button", { name: "Bookmarks" }).click();
    await expect(otherPage.getByText("Bookmarks are saved to your account")).toBeVisible();
    await expect(otherPage.getByRole("button", { name: /Delete bookmark/ })).toHaveCount(1);
    const remote = await (await otherPage.request.get(progressUrl)).json();
    expect(remote.progress.locator.format).toBe("epub");
    await other.close();
  });

  test("anonymous visitors can't use account APIs", async ({ request }) => {
    const res = await request.get("/api/me/progress/00000000-0000-4000-8000-000000000000");
    expect(res.status()).toBe(401);
    const session = await request.get("/api/auth/get-session");
    expect(await session.json()).toBeNull();
  });
});
