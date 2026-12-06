import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { makePng } from "../scripts/fixtures/png";
import { buildSampleEpub } from "../scripts/fixtures/sample-epub";
import { resetRateLimits } from "./db";
import { E2E_ADMIN_FILE, E2E_BOOK_PREFIX } from "./global-setup";

const PASSWORD = "lantern leaf reading room";

async function adminCredentials(): Promise<{ email: string; password: string }> {
  return JSON.parse(await readFile(E2E_ADMIN_FILE, "utf8"));
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/library/);
}

async function signUpReader(page: Page) {
  const email = `admin-probe-${Date.now()}@e2e.invalid`;
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Curious Reader");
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

test.describe("admin dashboard", () => {
  test.beforeAll(resetRateLimits);
  test.afterAll(resetRateLimits);

  test("visitors are sent to sign in, readers get a 404 and see no admin link", async ({ page, request }) => {
    await page.goto("/admin/books");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fadmin/);

    await signUpReader(page);
    await expect(page.getByRole("link", { name: "Admin", exact: true })).toHaveCount(0);
    const res = await page.goto("/admin");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Overview" })).toHaveCount(0);
    // The API refuses readers too, whatever the browser shows.
    const origin = new URL(page.url()).origin;
    const upload = await page.request.post("/api/admin/books/00000000-0000-4000-8000-000000000000/files?format=epub", { headers: { origin }, multipart: { file: { name: "x.epub", mimeType: "application/epub+zip", buffer: Buffer.from("x") } } });
    expect(upload.status()).toBe(404);
    const anon = await request.post("/api/admin/books/00000000-0000-4000-8000-000000000000/files?format=epub", { headers: { origin }, multipart: { file: { name: "x.epub", mimeType: "application/epub+zip", buffer: Buffer.from("x") } } });
    expect(anon.status()).toBe(401);
  });

  test("an admin creates a draft, uploads an EPUB and cover, sets the preview and publishes @mobile", async ({ page, browser }) => {
    test.setTimeout(90_000);
    const admin = await adminCredentials();
    await signIn(page, admin.email, admin.password);
    await page.getByRole("link", { name: "Admin", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    await expect(page.getByTestId("book-stats")).toContainText("Published");

    // Create a draft.
    await page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: "Books" }).click();
    const title = `${E2E_BOOK_PREFIX}Lantern Test ${Date.now()}`;
    await page.getByLabel("Title of the new book").fill(title);
    await page.getByRole("button", { name: "Create draft" }).click();
    await expect(page).toHaveURL(/\/admin\/books\/[0-9a-f-]{36}\?created=1/);
    await expect(page.getByTestId("book-status")).toHaveText("draft");
    const bookId = page.url().match(/books\/([0-9a-f-]{36})/)![1];
    const slug = await page.getByLabel("URL slug").inputValue();

    // Publishing is refused until the book is complete.
    await expect(page.getByTestId("publish-problems")).toContainText("Upload an EPUB or PDF file.");
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "isn’t ready to publish" })).toBeVisible();

    // Details, with a validation error first.
    const details = page.getByTestId("metadata-form");
    await details.getByLabel("Price").fill("-1");
    await details.getByLabel("Short description").fill("A test book made by the browser tests.");
    await details.getByRole("button", { name: "Save details" }).click();
    await expect(details.getByText("Enter a price such as 4.99 (or 0 for free).")).toBeVisible();
    // The rest of what was typed survives the error.
    await expect(details.getByLabel("Short description")).toHaveValue("A test book made by the browser tests.");
    await details.getByLabel("Price").fill("3.50");
    await details.getByRole("button", { name: "Save details" }).click();
    await expect(details.getByRole("status")).toHaveText("Book details saved.");

    // A file that isn't an EPUB is rejected; the sample EPUB is accepted.
    const epubBox = page.getByTestId("file-epub");
    await epubBox.getByLabel("Upload an EPUB").setInputFiles({ name: "notes.epub", mimeType: "application/epub+zip", buffer: Buffer.from("plain text") });
    await epubBox.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(epubBox.getByRole("alert")).toContainText("isn’t an EPUB");
    const epub = Buffer.from(await buildSampleEpub({ title, chapters: 4 }));
    await epubBox.getByLabel("Upload an EPUB").setInputFiles({ name: "lantern-test.epub", mimeType: "application/epub+zip", buffer: epub });
    await epubBox.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(epubBox.getByRole("status")).toContainText("Uploaded");
    await expect(epubBox).toContainText("lantern-test.epub");

    // Cover.
    await page.getByLabel("Upload a cover").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: Buffer.from(makePng(40, 60, [120, 60, 30])) });
    await page.locator("section", { has: page.getByRole("heading", { name: "Cover" }) }).getByRole("button", { name: "Upload", exact: true }).click();
    await expect(page.getByRole("img", { name: `Cover of ${title}` })).toBeVisible();

    // Free preview: the first chapter.
    const preview = page.getByTestId("preview-form");
    await preview.getByLabel("After a number of chapters").check();
    await preview.getByLabel("Number of chapters", { exact: true }).fill("1");
    await preview.getByRole("button", { name: "Save preview" }).click();
    await expect(preview.getByRole("status")).toContainText("EPUB: 1 of");
    await expect(page.getByTestId("preview-summary")).toContainText("EPUB: 1 of");

    // The draft isn't public yet.
    const visitor = await browser.newContext();
    const vp = await visitor.newPage();
    expect((await vp.goto(`/books/${slug}`))?.status()).toBe(404);
    expect((await vp.request.get(`/api/read/${bookId}/info`)).status()).toBe(404);
    expect((await vp.request.get(`/api/admin/books/${bookId}/cover`)).status()).toBe(401);
    expect((await vp.request.get(`/api/covers/${bookId}`)).status()).toBe(404);

    // Publish.
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByTestId("status-form").getByRole("status")).toHaveText("Published. The book is now in the store.");
    await expect(page.getByTestId("book-status")).toHaveText("published");

    // Now visitors see it, with the preview boundary the admin chose.
    await vp.goto(`/books/${slug}`);
    await expect(vp.getByRole("heading", { level: 1, name: title })).toBeVisible();
    const info = await (await vp.request.get(`/api/read/${bookId}/info`)).json();
    expect(info.access.level).toBe("preview");
    expect(info.epub.chapters.map((c: { status: string }) => c.status).filter((s: string) => s !== "locked")).toHaveLength(1);
    expect((await vp.request.get(`/api/covers/${bookId}`)).status()).toBe(200);
    await visitor.close();

    // The activity log recorded the work.
    await page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: "Activity log" }).click();
    const log = page.getByTestId("audit-table");
    for (const text of ["Created draft", "Uploaded the EPUB", "Uploaded the cover", "Changed the free preview", "Published"]) {
      await expect(log.getByText(new RegExp(`${text}.*${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`)).first()).toBeVisible();
    }

    // Archive it again so the store isn't left with test books.
    await page.goto(`/admin/books/${bookId}`);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Archive" }).click();
    await expect(page.getByTestId("book-status")).toHaveText("archived");
  });
});
