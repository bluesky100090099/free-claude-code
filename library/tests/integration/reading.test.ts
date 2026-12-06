/**
 * End-to-end authorisation tests for the reading routes, against the test database.
 * Route handlers are called directly; the viewer seam is mocked to act as different users.
 */
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleEpub } from "../../scripts/fixtures/sample-epub";
import { buildSamplePdf } from "../../scripts/fixtures/sample-pdf";
import { asPaymentEvent, insertUser } from "./users";

const viewer = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/server/auth/viewer", () => ({ getCurrentUserId: async () => viewer.userId }));

const enabled = process.env.INTEGRATION === "1";

describe.skipIf(!enabled)("protected reading routes", async () => {
  const { db } = await import("@/server/db/client");
  const s = await import("@/server/db/schema");
  const { storage } = await import("@/server/storage");
  const { buildEpubManifest, openEpub } = await import("@/server/content/epub");
  const { buildPdfManifest, openPdf } = await import("@/server/content/pdf");
  const { epubPreviewBoundary } = await import("@/domain/preview");
  const xhtml = await import("@/server/content/xhtml");
  const manifestRoute = await import("@/app/api/read/[bookId]/epub/manifest.json/route");
  const positionsRoute = await import("@/app/api/read/[bookId]/epub/positions.json/route");
  const resRoute = await import("@/app/api/read/[bookId]/epub/res/[...path]/route");
  const pdfRoute = await import("@/app/api/read/[bookId]/pdf/route");
  const infoRoute = await import("@/app/api/read/[bookId]/info/route");
  const searchRoute = await import("@/app/api/read/[bookId]/epub/search/route");
  const progressRoute = await import("@/app/api/me/progress/[bookId]/route");

  const ids = {} as Record<"pub" | "book" | "notEligible" | "draft" | "plan" | "purchaser" | "subscriber" | "expired" | "pastDueOld" | "ownerExpiredSub" | "admin", string>;
  let epubManifest: import("@/server/db/schema").EpubManifest;
  let epubSource: Uint8Array;

  const req = (url = "http://localhost/x", init?: RequestInit) => new Request(url, init);
  const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
  const asUser = (id: string | null) => (viewer.userId = id);
  const DAY = 86_400_000;

  async function attach(bookId: string, format: "epub" | "pdf", bytes: Uint8Array) {
    const manifest = format === "epub" ? await buildEpubManifest(await openEpub(bytes)) : await buildPdfManifest(await openPdf(bytes));
    const key = `books/${crypto.randomUUID()}/file.${format}`;
    await storage().put(key, bytes, format === "epub" ? "application/epub+zip" : "application/pdf");
    await db.insert(s.bookFiles).values({
      bookId,
      format,
      storageKey: key,
      sizeBytes: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      originalFilename: `sample.${format}`,
      manifest,
    });
    return manifest;
  }

  const user = (email: string, role: "reader" | "admin" = "reader") => insertUser(db as never, email, role);

  async function setPreview(values: Partial<typeof s.books.$inferInsert>) {
    await db.update(s.books).set(values).where(eq(s.books.id, ids.book));
  }

  const chapterPath = (i: number) => epubManifest.chapters[i].path.split("/");
  const getRes = (bookId: string, path: string[]) => resRoute.GET(req(), params({ bookId, path }) as never);
  const blockTexts = (html: string) => {
    const b = xhtml.body(xhtml.parseXhtml(html))!;
    return xhtml
      .blocks(xhtml.contentRoot(b))
      .filter((n) => !("attribs" in n && (n as { attribs: Record<string, string> }).attribs["data-ll-preview-cut"]))
      .map((n) => xhtml.plainText(n).trim());
  };

  beforeAll(async () => {
    await db.execute(sql`truncate table users, publishers, books, book_files, subscription_plans, rate_limits restart identity cascade`);
    const [pub] = await db.insert(s.publishers).values({ name: "Test Press", slug: "test-press" }).returning({ id: s.publishers.id });
    ids.pub = pub.id;
    const base = { publisherId: pub.id, description: "d", priceCents: 999, currency: "USD", status: "published" as const, previewMode: "percent" as const, previewPercent: 50 };
    const [b1, b2, b3] = await db
      .insert(s.books)
      .values([
        { ...base, slug: "eligible", title: "Eligible", subscriptionEligible: true },
        { ...base, slug: "not-eligible", title: "Not eligible", subscriptionEligible: false },
        { ...base, slug: "draft", title: "Draft", status: "draft" },
      ])
      .returning({ id: s.books.id });
    ids.book = b1.id;
    ids.notEligible = b2.id;
    ids.draft = b3.id;

    epubSource = await buildSampleEpub({ title: "Eligible" });
    epubManifest = (await attach(ids.book, "epub", epubSource)) as typeof epubManifest;
    await attach(ids.book, "pdf", await buildSamplePdf({ title: "Eligible" }));
    await attach(ids.notEligible, "epub", await buildSampleEpub({ title: "Not eligible" }));
    await attach(ids.draft, "epub", await buildSampleEpub({ title: "Draft" }));

    const [plan] = await db.insert(s.subscriptionPlans).values({ slug: "monthly", name: "Monthly", priceCents: 799 }).returning({ id: s.subscriptionPlans.id });
    ids.plan = plan.id;
    ids.purchaser = await user("buyer@test.invalid");
    ids.subscriber = await user("member@test.invalid");
    ids.expired = await user("lapsed@test.invalid");
    ids.pastDueOld = await user("pastdue@test.invalid");
    ids.ownerExpiredSub = await user("owner-lapsed@test.invalid");
    ids.admin = await user("admin@test.invalid", "admin");

    const now = Date.now();
    await asPaymentEvent(db, (tx) => tx.insert(s.entitlements).values([
      { userId: ids.purchaser, bookId: ids.book, source: "purchase" },
      { userId: ids.ownerExpiredSub, bookId: ids.book, source: "purchase" },
    ]));
    await asPaymentEvent(db, (tx) => tx.insert(s.subscriptions).values([
      { userId: ids.subscriber, planId: plan.id, status: "active", provider: "sandbox", providerRef: "s1", currentPeriodEnd: new Date(now + 10 * DAY) },
      { userId: ids.expired, planId: plan.id, status: "expired", provider: "sandbox", providerRef: "s2", currentPeriodEnd: new Date(now - 2 * DAY) },
      { userId: ids.pastDueOld, planId: plan.id, status: "past_due", provider: "sandbox", providerRef: "s3", currentPeriodEnd: new Date(now - 10 * DAY) },
      { userId: ids.ownerExpiredSub, planId: plan.id, status: "canceled", provider: "sandbox", providerRef: "s4", currentPeriodEnd: new Date(now - 5 * DAY) },
    ]));
  });

  beforeEach(async () => {
    asUser(null);
    await setPreview({ previewMode: "percent", previewPercent: 50, previewChapters: null, previewManual: null });
    await db.execute(sql`delete from rate_limits`);
  });

  afterAll(async () => {
    asUser(null);
  });

  describe("anonymous visitor", () => {
    it("can read the preview chapters", async () => {
      const boundary = epubPreviewBoundary(epubManifest.chapters, { mode: "percent", percent: 50, chapters: null, manual: null });
      expect(boundary.fullChapters).toBeGreaterThan(0);
      const res = await getRes(ids.book, chapterPath(1));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/xhtml+xml");
      expect(res.headers.get("cache-control")).toContain("no-store");
    });

    it("cannot read paid chapters", async () => {
      const last = epubManifest.chapters.length - 1;
      const res = await getRes(ids.book, chapterPath(last));
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("<body");
    });

    it("gets a manifest and positions that list only the preview", async () => {
      const boundary = epubPreviewBoundary(epubManifest.chapters, { mode: "percent", percent: 50, chapters: null, manual: null });
      const readable = boundary.partial ? boundary.partial.chapterIndex + 1 : boundary.fullChapters;
      const m = await (await manifestRoute.GET(req(), params({ bookId: ids.book }) as never)).json();
      const hrefs: string[] = m.readingOrder.map((l: { href: string }) => l.href);
      expect(hrefs).toHaveLength(readable + 1);
      expect(hrefs.at(-1)).toBe("preview-end.xhtml");
      for (const c of epubManifest.chapters.slice(readable)) expect(hrefs.some((h) => h.endsWith(c.path))).toBe(false);
      const p = await (await positionsRoute.GET(req(), params({ bookId: ids.book }) as never)).json();
      for (const pos of p.positions) expect(epubManifest.chapters.slice(readable).some((c) => pos.href.endsWith(c.path))).toBe(false);
    });

    it("never receives the original EPUB package or its OPF/nav files", async () => {
      for (const path of [["content.opf"], ["OEBPS", "content.opf"], ["OEBPS", "text", "nav.xhtml"], ["META-INF", "container.xml"], ["mimetype"]]) {
        expect((await getRes(ids.book, path)).status).toBe(404);
      }
    });

    it("searches only the preview text", async () => {
      const lastChapterText = blockTexts(new TextDecoder().decode((await (await import("jszip")).default.loadAsync(epubSource).then((z) => z.file(epubManifest.chapters.at(-1)!.path)!.async("uint8array")))));
      const word = lastChapterText.join(" ").match(/[A-Za-z]{9,}/)![0];
      const res = await searchRoute.GET(req(`http://localhost/x?q=${word}`), params({ bookId: ids.book }) as never);
      const data = await res.json();
      expect(data.limitedToPreview).toBe(true);
      const last = epubManifest.chapters.length - 1;
      expect(data.hits.every((h: { chapterIndex: number }) => h.chapterIndex < last)).toBe(true);
    });

    it("gets a genuine preview-only PDF", async () => {
      const res = await pdfRoute.GET(req(), params({ bookId: ids.book }) as never);
      expect(res.status).toBe(200);
      const doc = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
      const info = await (await infoRoute.GET(req(), params({ bookId: ids.book }) as never)).json();
      expect(info.pdf.pageCount).toBe(21);
      expect(doc.getPageCount()).toBe(info.pdf.readablePages);
      expect(doc.getPageCount()).toBeLessThan(21);
    });

    it("cannot save progress without an account", async () => {
      const res = await progressRoute.PUT(
        req("http://localhost/x", { method: "PUT", headers: { origin: "http://localhost", host: "localhost" }, body: JSON.stringify({ locator: { format: "pdf", page: 2 }, percent: 5 }) }),
        params({ bookId: ids.book }) as never,
      );
      expect(res.status).toBe(401);
    });
  });

  describe("preview boundary", () => {
    it("ends at the exact configured block, with images after it withheld", async () => {
      // Chapter 2 of the sample has its figure at block 5.
      const ch = 2;
      const harbour = epubManifest.resources.find((r) => r.path.endsWith("harbour.png"))!;
      expect(harbour.firstUse).toEqual({ chapterIndex: ch, blockIndex: 5 });
      const original = blockTexts(new TextDecoder().decode((await (await import("jszip")).default.loadAsync(epubSource).then((z) => z.file(epubManifest.chapters[ch].path)!.async("uint8array")))));

      await setPreview({ previewMode: "manual", previewManual: { chapterIndex: ch, blockIndex: 3 } });
      const html = await (await getRes(ids.book, chapterPath(ch))).text();
      expect(blockTexts(html)).toEqual(original.slice(0, 3));
      expect(html).toContain("The free preview ends here.");
      expect(html).not.toContain(original[3]);
      expect((await getRes(ids.book, harbour.path.split("/"))).status).toBe(403);
      expect((await getRes(ids.book, chapterPath(ch + 1))).status).toBe(403);

      await setPreview({ previewManual: { chapterIndex: ch, blockIndex: 6 } });
      expect(blockTexts(await (await getRes(ids.book, chapterPath(ch))).text())).toEqual(original.slice(0, 6));
      expect((await getRes(ids.book, harbour.path.split("/"))).status).toBe(200);
    });

    it("chapter mode ends exactly after the configured chapter", async () => {
      await setPreview({ previewMode: "chapters", previewChapters: 2 });
      expect((await getRes(ids.book, chapterPath(1))).status).toBe(200);
      expect((await getRes(ids.book, chapterPath(2))).status).toBe(403);
      const html = await (await getRes(ids.book, chapterPath(1))).text();
      expect(html).not.toContain("The free preview ends here.");
    });

    it("PDF preview ends at the configured page", async () => {
      await setPreview({ previewMode: "manual", previewManual: { page: 7 } });
      const doc = await PDFDocument.load(new Uint8Array(await (await pdfRoute.GET(req(), params({ bookId: ids.book }) as never)).arrayBuffer()));
      expect(doc.getPageCount()).toBe(7);
    });

    it("strips scripts and event handlers from served chapters", async () => {
      // Chapter 3 of the sample contains a script, an onclick and a javascript: link.
      await setPreview({ previewMode: "percent", previewPercent: 100 });
      const html = await (await getRes(ids.book, chapterPath(3))).text();
      expect(html).not.toMatch(/<script|onclick=|javascript:/i);
    });
  });

  describe("signed-in readers", () => {
    const lastChapter = () => chapterPath(epubManifest.chapters.length - 1);

    it("a purchaser can read the full book, EPUB and PDF", async () => {
      asUser(ids.purchaser);
      expect((await getRes(ids.book, lastChapter())).status).toBe(200);
      const m = await (await manifestRoute.GET(req(), params({ bookId: ids.book }) as never)).json();
      expect(m.readingOrder).toHaveLength(epubManifest.chapters.length);
      const doc = await PDFDocument.load(new Uint8Array(await (await pdfRoute.GET(req(), params({ bookId: ids.book }) as never)).arrayBuffer()));
      expect(doc.getPageCount()).toBe(21);
    });

    it("an active subscriber can read eligible books", async () => {
      asUser(ids.subscriber);
      expect((await getRes(ids.book, lastChapter())).status).toBe(200);
    });

    it("an active subscriber only gets the preview of books outside the membership", async () => {
      asUser(ids.subscriber);
      expect((await getRes(ids.notEligible, lastChapter())).status).toBe(403);
      expect((await getRes(ids.notEligible, chapterPath(1))).status).toBe(200);
    });

    it("an expired subscription is denied", async () => {
      asUser(ids.expired);
      expect((await getRes(ids.book, lastChapter())).status).toBe(403);
      asUser(ids.pastDueOld);
      expect((await getRes(ids.book, lastChapter())).status).toBe(403);
    });

    it("a purchased book stays readable after the subscription ends", async () => {
      asUser(ids.ownerExpiredSub);
      expect((await getRes(ids.book, lastChapter())).status).toBe(200);
      const info = await (await infoRoute.GET(req(), params({ bookId: ids.book }) as never)).json();
      expect(info.access).toEqual({ level: "full", reason: "purchase" });
    });

    it("a revoked purchase falls back to the preview", async () => {
      await db.update(s.entitlements).set({ revokedAt: new Date() }).where(eq(s.entitlements.userId, ids.purchaser));
      asUser(ids.purchaser);
      expect((await getRes(ids.book, lastChapter())).status).toBe(403);
      await asPaymentEvent(db, (tx) => tx.update(s.entitlements).set({ revokedAt: null }).where(eq(s.entitlements.userId, ids.purchaser)));
    });

    it("can save progress from the same origin, but not cross-site", async () => {
      asUser(ids.purchaser);
      const body = JSON.stringify({ locator: { format: "epub", chapterIndex: 2, progress: 0.4 }, percent: 31 });
      const cross = await progressRoute.PUT(req("http://localhost/x", { method: "PUT", headers: { origin: "https://evil.example", host: "localhost" }, body }), params({ bookId: ids.book }) as never);
      expect(cross.status).toBe(403);
      const ok = await progressRoute.PUT(req("http://localhost/x", { method: "PUT", headers: { origin: "http://localhost", host: "localhost" }, body }), params({ bookId: ids.book }) as never);
      expect(ok.status).toBe(200);
      const got = await (await progressRoute.GET(req(), params({ bookId: ids.book }) as never)).json();
      expect(got.progress).toMatchObject({ locator: { format: "epub", chapterIndex: 2, progress: 0.4 }, percent: 31 });
    });
  });

  describe("invalid requests", () => {
    it("rejects invalid and unknown book ids", async () => {
      for (const bookId of ["not-a-uuid", "00000000-0000-4000-8000-000000000000", "'; drop table books;--"]) {
        expect((await infoRoute.GET(req(), params({ bookId }) as never)).status).toBe(404);
        expect((await getRes(bookId, chapterPath(1))).status).toBe(404);
        expect((await pdfRoute.GET(req(), params({ bookId }) as never)).status).toBe(404);
      }
    });

    it("hides draft books from readers, even by id", async () => {
      asUser(ids.subscriber);
      expect((await infoRoute.GET(req(), params({ bookId: ids.draft }) as never)).status).toBe(404);
      expect((await getRes(ids.draft, chapterPath(1))).status).toBe(404);
    });

    it("rejects path traversal and undeclared files", async () => {
      for (const path of [["..", "..", "etc", "passwd"], ["OEBPS", "..", "..", "mimetype"], ["OEBPS", "text", "missing.xhtml"], ["%2e%2e", "x"]]) {
        expect((await getRes(ids.book, path)).status).toBe(404);
      }
    });

    it("rate-limits heavy clients", async () => {
      const { READ_LIMIT } = await import("@/server/content/http");
      await db.execute(sql`insert into rate_limits (key, window_start, count) values ('read:ip:unknown', now(), ${READ_LIMIT.requests})`);
      expect((await infoRoute.GET(req(), params({ bookId: ids.book }) as never)).status).toBe(429);
    });
  });
});
