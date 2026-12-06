import { expect, test, type Page, type Response } from "@playwright/test";

const EPUB_BOOK = "the-lamplighters-almanac";
const PDF_BOOK = "the-cartographer-of-small-hours";

/** Collect console errors, page errors and API responses for a page. */
function watch(page: Page) {
  const errors: string[] = [];
  const responses: Response[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => responses.push(r));
  return { errors, responses };
}

test.describe("book detail page", () => {
  test("shows metadata, preview availability and honest purchase status", async ({ page }) => {
    const w = watch(page);
    await page.goto(`/books/${PDF_BOOK}`);
    await expect(page.getByRole("heading", { level: 1, name: "The Cartographer of Small Hours" })).toBeVisible();
    await expect(page.getByText("by Rowan Ellery")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Synopsis" })).toBeVisible();
    await expect(page.getByTestId("epub-preview-summary")).toContainText("about the first");
    await expect(page.getByTestId("pdf-preview-summary")).toContainText("pages 1–11 of 21");
    await expect(page.getByRole("link", { name: "Read the preview" })).toHaveAttribute("href", `/read/${PDF_BOOK}?format=epub`);
    await expect(page.getByRole("link", { name: "PDF preview" })).toHaveAttribute("href", `/read/${PDF_BOOK}?format=pdf`);
    // The browser tests run with the local sandbox: checkout is labelled as a test, and a
    // visitor is asked to sign in before buying.
    await expect(page.getByTestId("test-checkout-note")).toContainText("No real payment is taken");
    await expect(page.getByTestId("buy-form").getByRole("button", { name: "Sign in to buy" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "You may also like" })).toBeVisible();
    const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent()) ?? "{}");
    expect(ld["@type"]).toBe("Book");
    expect(w.errors).toEqual([]);
  });

  test("unknown books are 404", async ({ page }) => {
    const res = await page.goto("/books/no-such-book");
    expect(res?.status()).toBe(404);
  });

  test("works on a phone @mobile", async ({ page }) => {
    await page.goto(`/books/${EPUB_BOOK}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Read the preview" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe("EPUB reader", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.clear());
  });

  test("reads the preview, navigates, and stops at the boundary", async ({ page }) => {
    const w = watch(page);
    await page.goto(`/read/${EPUB_BOOK}?format=epub`);
    const location = page.getByTestId("reader-location");
    await expect(location).toHaveText("Title page", { timeout: 20_000 });
    await expect(page.frameLocator("iframe.readium-navigator-iframe >> nth=0").locator("body")).toBeVisible();

    await page.getByRole("button", { name: "Next page" }).click();
    await expect(location).toHaveText("Chapter 1: Evening");

    // Keyboard navigation moves the reading position.
    const progress = page.getByRole("progressbar", { name: "Progress through the book" });
    const before = await progress.getAttribute("aria-valuenow");
    await page.locator("main").click({ position: { x: 5, y: 5 } }).catch(() => {});
    await page.keyboard.press("ArrowRight");
    await expect(progress).not.toHaveAttribute("aria-valuenow", before!);

    // Contents: locked chapters are listed but not openable.
    await page.getByRole("button", { name: "Contents" }).click();
    const toc = page.getByTestId("toc");
    await expect(toc.getByRole("button", { name: /Chapter 2: The Harbour/ })).toBeVisible();
    await expect(toc.getByText("Chapter 6: The Vote")).toBeVisible();
    await expect(toc.getByRole("button", { name: /Chapter 6/ })).toHaveCount(0);
    await toc.getByRole("button", { name: /Chapter 3: Rope Walk/ }).click();
    await expect(location).toHaveText("Chapter 3: Rope Walk");

    // Page forward to the end of the preview.
    for (let i = 0; i < 12 && (await page.getByTestId("preview-boundary").count()) === 0; i++) {
      await page.getByRole("button", { name: "Next page" }).click();
      await page.waitForTimeout(400);
    }
    await expect(page.getByTestId("preview-boundary")).toBeVisible();
    await expect(page.getByTestId("preview-boundary")).toContainText("the rest of “Chapter 3: Rope Walk” and 3 more chapters");
    await expect(location).toHaveText("End of the free preview");

    // Network: only preview resources were requested, all authorised, all private.
    const api = w.responses.filter((r) => new URL(r.url()).pathname.startsWith("/api/read/"));
    expect(api.length).toBeGreaterThan(3);
    for (const r of api) {
      expect(r.status(), r.url()).toBe(200);
      expect(r.headers()["cache-control"]).toContain("no-store");
    }
    const urls = api.map((r) => r.url());
    expect(urls.some((u) => /chapter-[4-6]\.xhtml/.test(u))).toBe(false);
    expect(w.responses.some((r) => /\.epub($|\?)/.test(r.url()) || r.url().includes("/storage/"))).toBe(false);
    expect(w.errors).toEqual([]);
  });

  test("display settings, bookmarks and search", async ({ page }) => {
    await page.goto(`/read/${EPUB_BOOK}?format=epub`);
    await expect(page.getByTestId("reader-location")).toHaveText("Title page", { timeout: 20_000 });
    await page.getByRole("button", { name: "Next page" }).click();

    await page.getByRole("button", { name: "Display settings" }).click();
    await page.getByText("Night", { exact: true }).click();
    await page.getByRole("button", { name: "Larger text" }).click();
    await expect(page.locator("[data-theme=night]")).toBeVisible();
    await expect(page.getByText("110%")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Display settings" })).toBeFocused();

    await page.getByRole("button", { name: "Bookmark this page" }).click();
    await expect(page.getByRole("button", { name: "Remove bookmark from this page" })).toBeVisible();
    await page.getByRole("button", { name: "Bookmarks" }).click();
    await expect(page.getByRole("button", { name: /^Chapter 1: Evening/ })).toBeVisible();
    await page.getByRole("button", { name: "Close bookmarks" }).click();

    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByLabel("Search text").fill("harbour");
    await page.getByRole("button", { name: "Find" }).click();
    await expect(page.getByTestId("search-count")).toContainText("match");
    await expect(page.getByText("Searches the free preview only.")).toBeVisible();
  });

  test("remembers the reading position", async ({ context }) => {
    // A fresh page in the same context, without the storage-clearing init script.
    const page = await context.newPage();
    await page.goto(`/read/${EPUB_BOOK}?format=epub`);
    const location = page.getByTestId("reader-location");
    await expect(location).toHaveText(/Title page|Chapter/, { timeout: 20_000 });
    await page.getByRole("button", { name: "Contents" }).click();
    await page.getByTestId("toc").getByRole("button", { name: /Chapter 2: The Harbour/ }).click();
    await expect(location).toHaveText("Chapter 2: The Harbour");
    await page.goto(`/books/${EPUB_BOOK}`);
    await expect(page.getByRole("link", { name: "Continue reading" })).toBeVisible();
    await page.getByRole("link", { name: "Continue reading" }).click();
    await expect(page.getByTestId("reader-location")).toHaveText("Chapter 2: The Harbour", { timeout: 20_000 });
  });
});

test.describe("PDF reader", () => {
  test("renders preview pages only and stops at the last preview page", async ({ page }) => {
    const w = watch(page);
    await page.addInitScript(() => localStorage.clear());
    await page.goto(`/read/${PDF_BOOK}?format=pdf`);
    const location = page.getByTestId("reader-location");
    await expect(location).toHaveText("Page 1 of 21", { timeout: 20_000 });
    await expect(page.getByTestId("pdf-canvas")).toHaveAttribute("data-page", "1");

    await page.keyboard.press("ArrowRight");
    await expect(location).toHaveText("Page 2 of 21");

    await page.getByRole("button", { name: "Contents" }).click();
    await expect(page.getByTestId("toc").getByText("Locked · p. 14")).toBeVisible();
    await page.getByTestId("toc").getByRole("button", { name: /Chapter 3/ }).click();
    await expect(location).toHaveText("Page 10 of 21");

    await page.getByRole("button", { name: "Next page" }).click();
    await expect(location).toHaveText("Page 11 of 21");
    await expect(page.getByTestId("preview-boundary")).toBeVisible();
    await expect(page.getByTestId("pdf-preview-end")).toContainText("Pages 12–21 are not included");
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(location).toHaveText("Page 11 of 21");

    const pdfResponses = w.responses.filter((r) => new URL(r.url()).pathname.endsWith("/pdf"));
    expect(pdfResponses.length).toBeGreaterThan(0);
    for (const r of pdfResponses) expect(r.headers()["x-preview-pages"]).toBe("11");
    expect(w.errors).toEqual([]);
  });
});

test.describe("direct requests", () => {
  test("locked content and private files are not reachable by URL", async ({ request }) => {
    const info = await (await request.get(`/books/${EPUB_BOOK}`)).text();
    expect(info).not.toContain("/storage/");
    const page = await request.get(`/read/${EPUB_BOOK}`);
    expect(page.status()).toBe(200);
    // The id appears in the page's serialised props (quotes may be escaped).
    const id = /bookId\\?"\s*:\s*\\?"([0-9a-f-]{36})/.exec(await page.text())?.[1];
    expect(id).toBeTruthy();
    const base = `/api/read/${id}/epub/res/OEBPS/text`;
    expect((await request.get(`${base}/chapter-1.xhtml`)).status()).toBe(200);
    expect((await request.get(`${base}/chapter-6.xhtml`)).status()).toBe(403);
    expect((await request.get(`/api/read/${id}/epub/res/OEBPS/content.opf`)).status()).toBe(404);
    expect((await request.get(`/storage/`)).status()).toBe(404);
    expect((await request.get(`/api/read/not-a-uuid/info`)).status()).toBe(404);
  });
});
