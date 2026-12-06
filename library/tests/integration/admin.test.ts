/**
 * Admin dashboard authorization and behaviour, against the test database.
 * The viewer seam is mocked to act as an anonymous visitor, a reader or an administrator;
 * route handlers, server actions and page guards are the real ones.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makePng } from "../../scripts/fixtures/png";
import { buildSampleEpub } from "../../scripts/fixtures/sample-epub";
import { buildSamplePdf } from "../../scripts/fixtures/sample-pdf";
import { asPaymentEvent, insertUser } from "./users";

type V = { id: string; email: string; name: string; role: "reader" | "admin"; emailVerified: boolean; hemisphere: null; sessionId: string; twoFactorEnabled: boolean; secondFactor: boolean };
const state = vi.hoisted(() => ({ viewer: null as V | null }));
vi.mock("@/server/auth/viewer", () => ({
  getCurrentUser: async () => state.viewer,
  getCurrentUserId: async () => state.viewer?.id ?? null,
}));
// Outside a Next.js request there is no cache to revalidate.
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const enabled = process.env.INTEGRATION === "1";
const ORIGIN = "http://localhost:3000";

describe.skipIf(!enabled)("admin dashboard", async () => {
  const { db } = await import("@/server/db/client");
  const s = await import("@/server/db/schema");
  const { storage } = await import("@/server/storage");
  const actions = await import("@/app/admin/actions");
  const guard = await import("@/server/admin/guard");
  const books = await import("@/server/admin/books");
  const catalog = await import("@/server/catalog/books");
  const filesRoute = await import("@/app/api/admin/books/[bookId]/files/route");
  const coverRoute = await import("@/app/api/admin/books/[bookId]/cover/route");
  const publicCover = await import("@/app/api/covers/[bookId]/route");
  const infoRoute = await import("@/app/api/read/[bookId]/info/route");

  const people = {} as Record<"admin" | "reader" | "other", V>;
  let epub: Uint8Array;
  let pdf: Uint8Array;

  const asAnon = () => (state.viewer = null);
  const asReader = () => (state.viewer = people.reader);
  const asAdmin = () => (state.viewer = people.admin);
  const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) }) as never;
  const form = (o: Record<string, string | string[]>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
    return f;
  };
  function upload(bookId: string, kind: "epub" | "pdf" | "cover", bytes: Uint8Array, name: string, opts: { origin?: string | null; method?: string } = {}) {
    const body = new FormData();
    body.set("file", new File([Buffer.from(bytes)], name));
    const headers: Record<string, string> = { host: "localhost:3000" };
    if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
    const url = kind === "cover" ? `${ORIGIN}/api/admin/books/${bookId}/cover` : `${ORIGIN}/api/admin/books/${bookId}/files?format=${kind}`;
    const req = new Request(url, { method: opts.method ?? "POST", body: opts.method === "DELETE" ? undefined : body, headers });
    const route = kind === "cover" ? coverRoute : filesRoute;
    return (opts.method === "DELETE" ? route.DELETE : route.POST)(req, params({ bookId }));
  }
  const auditFor = async (targetId: string) => db.select().from(s.adminAuditLog).where(eq(s.adminAuditLog.targetId, targetId));
  const bookRow = async (id: string) => (await db.select().from(s.books).where(eq(s.books.id, id)))[0];

  async function newDraft(title = "A Draft Book") {
    asAdmin();
    return (await books.createDraftBook(people.admin as never, { title })).id;
  }
  /** A draft with everything needed to publish. */
  async function readyDraft(title: string) {
    const id = await newDraft(title);
    await db.update(s.books).set({ description: "A short description.", priceCents: 499 }).where(eq(s.books.id, id));
    expect((await upload(id, "epub", epub, "book.epub")).status).toBe(201);
    return id;
  }

  beforeAll(async () => {
    await db.execute(sql`truncate table users, publishers, books, book_files, contributors, genres, subscription_plans, admin_audit_log, rate_limits restart identity cascade`);
    await db.insert(s.publishers).values({ name: "Admin Press", slug: "admin-press" });
    for (const [k, role] of [["admin", "admin"], ["reader", "reader"], ["other", "reader"]] as const) {
      const email = `${k}@test.invalid`;
      const id = await insertUser(db as never, email, role);
      people[k] = { id, email, name: k, role, emailVerified: true, hemisphere: null, sessionId: crypto.randomUUID(), twoFactorEnabled: true, secondFactor: true };
    }
    epub = await buildSampleEpub({ title: "Uploaded", chapters: 4 });
    pdf = await buildSamplePdf({ title: "Uploaded" });
  });
  beforeEach(() => asAnon());

  // ─── Who may use the admin ───────────────────────────────────────────────────────────────

  describe("reader versus admin access", () => {
    it("admin pages send visitors to sign in and give readers a 404", async () => {
      asAnon();
      const anon = await guard.requireAdminPage("/admin/books").catch((e) => e);
      expect(String(anon.digest ?? anon.message)).toMatch(/NEXT_REDIRECT.*\/sign-in\?next=%2Fadmin%2Fbooks/);
      asReader();
      const reader = await guard.requireAdminPage("/admin").catch((e) => e);
      expect(String(reader.digest ?? reader.message)).toMatch(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
      asAdmin();
      await expect(guard.requireAdminPage("/admin")).resolves.toMatchObject({ id: people.admin.id });
    });

    it("every admin page calls the server-side guard itself", async () => {
      const dir = path.resolve("src/app/admin");
      const pages: string[] = [];
      async function walk(d: string) {
        for (const e of await readdir(d, { withFileTypes: true })) {
          if (e.isDirectory()) await walk(path.join(d, e.name));
          else if (e.name === "page.tsx" || e.name === "layout.tsx") pages.push(path.join(d, e.name));
        }
      }
      await walk(dir);
      expect(pages.length).toBeGreaterThanOrEqual(9);
      for (const p of pages) expect(await readFile(p, "utf8"), p).toMatch(/await requireAdminPage\(/);
    });

    it("every admin server action refuses readers and anonymous visitors before doing anything", async () => {
      const id = await newDraft("Guarded");
      const before = await bookRow(id);
      const calls: [string, FormData][] = [
        ["createBookAction", form({ title: "Sneaky" })],
        ["saveBookMetadataAction", form({ bookId: id, title: "Hacked", slug: "hacked" })],
        ["changeBookStatusAction", form({ bookId: id, status: "published" })],
        ["deleteBookAction", form({ bookId: id, confirm: "delete" })],
        ["saveBookCreditsAction", form({ bookId: id })],
        ["saveBookGenresAction", form({ bookId: id })],
        ["saveBookPreviewAction", form({ bookId: id, mode: "percent", percent: "100" })],
        ["saveContributorAction", form({ name: "Mallory" })],
        ["deleteContributorAction", form({ id: crypto.randomUUID() })],
        ["saveGenreAction", form({ name: "Mallory" })],
        ["deleteGenreAction", form({ id: crypto.randomUUID() })],
        ["grantBookAction", form({ userId: people.reader.id, bookId: id })],
        ["setEntitlementAction", form({ entitlementId: crypto.randomUUID(), revoke: "0" })],
        ["addMembershipAction", form({ userId: people.reader.id, planId: crypto.randomUUID(), periodEnd: "2099-01-01" })],
        ["endMembershipAction", form({ subscriptionId: crypto.randomUUID() })],
        ["savePlanAction", form({ name: "Free for me", price: "0.01", currency: "USD", interval: "month", scope: "all_eligible" })],
        ["refundOrderAction", form({ orderId: crypto.randomUUID(), confirm: "refund" })],
        ["saveStoreSettingsAction", form({ defaultCurrency: "EUR" })],
        ["createCouponAction", form({ code: "SNEAKY-100", kind: "percent", percent: "90", scope: "all_books" })],
        ["setCouponActiveAction", form({ couponId: crypto.randomUUID(), active: "1" })],
      ];
      const exported = Object.keys(actions).filter((k) => typeof (actions as Record<string, unknown>)[k] === "function");
      expect(exported.sort()).toEqual(calls.map(([n]) => n).sort());
      for (const who of [asAnon, asReader]) {
        who();
        for (const [name, f] of calls) {
          const r = await (actions as unknown as Record<string, (p: null, f: FormData) => Promise<{ ok: boolean; message: string }>>)[name](null, f);
          expect(r, name).toMatchObject({ ok: false, message: "You don’t have permission to do that." });
        }
      }
      expect(await bookRow(id)).toEqual(before);
      expect(await db.select().from(s.contributors)).toHaveLength(0);
      expect(await db.select().from(s.entitlements)).toHaveLength(0);
      expect(await db.select().from(s.subscriptionPlans)).toHaveLength(0);
      expect(await db.select().from(s.coupons).where(eq(s.coupons.code, "SNEAKY-100"))).toHaveLength(0);
    });

    it("admin API routes answer 401 signed out, 404 to readers and 403 to cross-site requests", async () => {
      const id = await newDraft("Route guard");
      asAnon();
      expect((await upload(id, "epub", epub, "a.epub")).status).toBe(401);
      expect((await coverRoute.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }))).status).toBe(401);
      asReader();
      expect((await upload(id, "epub", epub, "a.epub")).status).toBe(404);
      expect((await upload(id, "cover", makePng(4, 6, [1, 2, 3]), "c.png")).status).toBe(404);
      expect((await upload(id, "epub", epub, "a.epub", { method: "DELETE" })).status).toBe(404);
      expect((await coverRoute.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }))).status).toBe(404);
      asAdmin();
      expect((await upload(id, "epub", epub, "a.epub", { origin: "https://evil.example" })).status).toBe(403);
      expect((await upload(id, "epub", epub, "a.epub", { origin: null })).status).toBe(403);
      expect(await db.select().from(s.bookFiles).where(eq(s.bookFiles.bookId, id))).toHaveLength(0);
    });
  });

  // ─── Privilege escalation ────────────────────────────────────────────────────────────────

  describe("privilege escalation", () => {
    it("no admin action changes a role, even when the form asks for one", async () => {
      asAdmin();
      const sneaky = form({ name: "Me", slug: "", bio: "", role: "admin", userId: people.reader.id, email: people.reader.email });
      await actions.saveContributorAction(null, sneaky);
      await actions.grantBookAction(null, form({ userId: people.reader.id, bookId: crypto.randomUUID(), role: "admin" }));
      const [r] = await db.select({ role: s.users.role }).from(s.users).where(eq(s.users.id, people.reader.id));
      expect(r.role).toBe("reader");
      const src = await readFile("src/app/admin/actions.ts", "utf8");
      expect(src).not.toMatch(/setUserRole|from ["'][^"']*provisioning["']|users\.role|role:\s*["'](admin|reader)/);
    });

    it("the database refuses role changes made outside the provisioning command", async () => {
      await expect(db.update(s.users).set({ role: "admin" }).where(eq(s.users.id, people.reader.id))).rejects.toThrow();
      await expect(db.insert(s.users).values({ email: "direct@test.invalid", name: "x", role: "admin" })).rejects.toThrow();
      await expect(db.execute(sql`update users set role = 'admin' where id = ${people.other.id}`)).rejects.toThrow();
      // Other profile changes still work, and readers can still be created normally.
      await db.update(s.users).set({ name: "Renamed" }).where(eq(s.users.id, people.other.id));
      const [o] = await db.select().from(s.users).where(eq(s.users.id, people.other.id));
      expect(o).toMatchObject({ name: "Renamed", role: "reader" });
    });

    it("the provisioning command grants and removes admin rights, with checks and an audit entry", async () => {
      const { setUserRole, listAdmins, ProvisioningError } = await import("@/server/admin/provisioning");
      const unverified = await insertUser(db as never, "unverified@test.invalid", "reader", false);
      await expect(setUserRole(db as never, { email: "nobody@test.invalid", role: "admin", actorLabel: "cli:test" })).rejects.toBeInstanceOf(ProvisioningError);
      await expect(setUserRole(db as never, { email: "unverified@test.invalid", role: "admin", actorLabel: "cli:test" })).rejects.toThrow(/confirmed/);
      expect((await db.select().from(s.users).where(eq(s.users.id, unverified)))[0].role).toBe("reader");

      await setUserRole(db as never, { email: "OTHER@test.invalid", role: "admin", actorLabel: "cli:test" });
      expect((await listAdmins(db as never)).map((a) => a.email).sort()).toEqual(["admin@test.invalid", "other@test.invalid"]);
      const [log] = await db.select().from(s.adminAuditLog).where(and(eq(s.adminAuditLog.targetId, people.other.id), eq(s.adminAuditLog.action, "user.admin_granted")));
      expect(log).toMatchObject({ actorLabel: "cli:test", targetType: "user" });

      await setUserRole(db as never, { email: "other@test.invalid", role: "reader", actorLabel: "cli:test" });
      expect((await db.select().from(s.users).where(eq(s.users.id, people.other.id)))[0].role).toBe("reader");
      await expect(setUserRole(db as never, { email: "admin@test.invalid", role: "reader", actorLabel: "cli:test" })).rejects.toThrow(/last administrator/);
    });

    it("the provisioning module is not reachable from any page, action or route", async () => {
      const offenders: string[] = [];
      async function walk(d: string) {
        for (const e of await readdir(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) await walk(p);
          else if (/\.(ts|tsx)$/.test(e.name) && !p.endsWith(path.join("admin", "provisioning.ts"))) {
            if (/from ["'][^"']*admin\/provisioning["']|import\(["'][^"']*provisioning["']\)|setUserRole|app\.role_change/.test(await readFile(p, "utf8"))) offenders.push(p);
          }
        }
      }
      await walk(path.resolve("src"));
      expect(offenders).toEqual([]);
    });
  });

  // ─── Uploads ─────────────────────────────────────────────────────────────────────────────

  describe("uploads", () => {
    it("stores a valid EPUB privately with its manifest, checksum and an audit entry", async () => {
      const id = await newDraft("Upload me");
      const res = await upload(id, "epub", epub, "../../etc/My Book.epub");
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({ ok: true, format: "epub" });
      const [f] = await db.select().from(s.bookFiles).where(eq(s.bookFiles.bookId, id));
      expect(f.storageKey).toMatch(/^books\/[0-9a-f-]{36}\/file\.epub$/);
      expect(f.originalFilename).toBe("My Book.epub");
      expect(f.sha256).toBe(createHash("sha256").update(epub).digest("hex"));
      expect(f.manifest.format).toBe("epub");
      expect(Buffer.from((await storage().get(f.storageKey))!)).toEqual(Buffer.from(epub));
      expect((await auditFor(id)).map((a) => a.action)).toContain("book_file.uploaded");
    });

    it("replacing a file swaps the stored object and removes the old one", async () => {
      const id = await newDraft("Replace me");
      expect((await upload(id, "pdf", pdf, "a.pdf")).status).toBe(201);
      const [old] = await db.select().from(s.bookFiles).where(eq(s.bookFiles.bookId, id));
      const other = await buildSamplePdf({ title: "Second", chapters: 2 });
      expect((await upload(id, "pdf", other, "b.pdf")).status).toBe(201);
      const rows = await db.select().from(s.bookFiles).where(eq(s.bookFiles.bookId, id));
      expect(rows).toHaveLength(1);
      expect(rows[0].storageKey).not.toBe(old.storageKey);
      expect(await storage().get(old.storageKey)).toBeNull();
      expect((await auditFor(id)).map((a) => a.action)).toContain("book_file.replaced");
    });

    it("rejects files that fail the EPUB/PDF validation, with clear messages and nothing stored", async () => {
      const id = await newDraft("Bad uploads");
      const cases: [ "epub" | "pdf", Uint8Array, string, RegExp][] = [
        ["epub", new TextEncoder().encode("just some text"), "fake.epub", /isn’t an EPUB/],
        ["epub", pdf, "renamed.epub", /isn’t an EPUB/],
        ["epub", epub, "book.zip", /Choose a \.epub file/],
        ["pdf", epub, "fake.pdf", /isn’t a PDF/],
        ["pdf", new TextEncoder().encode("%PDF-1.7\nnot really"), "broken.pdf", /couldn’t be (used|read)/],
        ["epub", new Uint8Array(), "empty.epub", /empty/],
      ];
      // A ZIP that isn't an EPUB (no mimetype): rejected by the reader's own parser.
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      zip.file("hello.txt", "hi");
      cases.push(["epub", await zip.generateAsync({ type: "uint8array" }), "plain.epub", /mimetype/]);
      asAdmin();
      for (const [fmt, bytes, name, msg] of cases) {
        const res = await upload(id, fmt, bytes, name);
        expect(res.status, name).toBe(400);
        expect((await res.json()).error, name).toMatch(msg);
      }
      expect(await db.select().from(s.bookFiles).where(eq(s.bookFiles.bookId, id))).toHaveLength(0);
      // Nothing was written to storage for this book. (Only this book's folder is checked:
      // other test files store books in the same directory in parallel.)
      expect(await readdir(path.resolve(".test-storage/books", id)).catch(() => [] as string[])).toEqual([]);
    });

    it("refuses oversized uploads before reading them, and unknown formats", async () => {
      const id = await newDraft("Big");
      asAdmin();
      const req = new Request(`${ORIGIN}/api/admin/books/${id}/files?format=epub`, {
        method: "POST",
        headers: { host: "localhost:3000", origin: ORIGIN, "content-type": "multipart/form-data; boundary=x", "content-length": String(500 * 1024 * 1024) },
        body: "--x--",
      });
      expect((await filesRoute.POST(req, params({ bookId: id }))).status).toBe(413);
      const odd = new Request(`${ORIGIN}/api/admin/books/${id}/files?format=mobi`, { method: "POST", headers: { host: "localhost:3000", origin: ORIGIN }, body: new FormData() });
      expect((await filesRoute.POST(odd, params({ bookId: id }))).status).toBe(400);
      const bigCover = new Uint8Array(6 * 1024 * 1024);
      bigCover.set(makePng(2, 2, [0, 0, 0]));
      expect((await upload(id, "cover", bigCover, "big.png")).status).toBe(413);
    });

    it("accepts PNG/JPEG/WebP covers only, and serves draft covers to admins alone", async () => {
      const id = await newDraft("Covered");
      const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
      const svgRes = await upload(id, "cover", svg, "cover.png");
      expect(svgRes.status).toBe(400);
      expect((await svgRes.json()).error).toMatch(/PNG, JPEG or WebP/);
      expect((await upload(id, "cover", makePng(20, 30, [200, 100, 50]), "cover.png")).status).toBe(201);
      const book = await bookRow(id);
      expect(book.coverKey).toMatch(/^covers\/[0-9a-f-]{36}\/file\.png$/);
      // Public route: drafts' covers don't exist.
      expect((await publicCover.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }))).status).toBe(404);
      asAdmin();
      const own = await coverRoute.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }));
      expect(own.status).toBe(200);
      expect(own.headers.get("content-type")).toBe("image/png");
      expect(own.headers.get("cache-control")).toMatch(/no-store/);
      const key = book.coverKey!;
      expect((await upload(id, "cover", makePng(1, 1, [0, 0, 0]), "", { method: "DELETE" })).status).toBe(200);
      expect((await bookRow(id)).coverKey).toBeNull();
      expect(await storage().get(key)).toBeNull();
    });
  });

  // ─── Drafts ──────────────────────────────────────────────────────────────────────────────

  describe("draft protection", () => {
    it("drafts stay out of the store and the reading API for everyone but admins", async () => {
      const id = await readyDraft("Secret Draft");
      const { slug } = await bookRow(id);
      expect((await catalog.listBooks({ q: "Secret Draft" })).map((b) => b.id)).not.toContain(id);
      expect(await catalog.getBookBySlug(slug)).toBeNull();
      for (const who of [asAnon, asReader]) {
        who();
        expect((await infoRoute.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }))).status).toBe(404);
      }
      asAdmin();
      expect((await infoRoute.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }))).status).toBe(200);
      expect(await catalog.getBookBySlug(slug, { anyStatus: true })).not.toBeNull();
    });

    it("publishing makes a ready book public; archiving hides it again", async () => {
      const id = await readyDraft("Going Public");
      asAdmin();
      const r = await actions.changeBookStatusAction(null, form({ bookId: id, status: "published" }));
      expect(r).toMatchObject({ ok: true });
      const b = await bookRow(id);
      expect(b.status).toBe("published");
      expect(b.publishedOn).not.toBeNull();
      expect(await catalog.getBookBySlug(b.slug)).not.toBeNull();
      asReader();
      expect((await infoRoute.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }))).status).toBe(200);
      asAdmin();
      expect(await actions.changeBookStatusAction(null, form({ bookId: id, status: "archived" }))).toMatchObject({ ok: true });
      expect(await catalog.getBookBySlug(b.slug)).toBeNull();
      expect((await auditFor(id)).map((a) => a.action)).toEqual(expect.arrayContaining(["book.created", "book.published", "book.archived"]));
    });
  });

  // ─── Editing books ───────────────────────────────────────────────────────────────────────

  describe("book updates", () => {
    const meta = (bookId: string, o: Record<string, string> = {}) =>
      form({
        bookId,
        title: "Edited Title",
        subtitle: "",
        slug: "edited-title",
        description: "Short.",
        synopsis: "Long.",
        language: "en",
        publishedOn: "",
        pageCount: "",
        price: "4.99",
        currency: "usd",
        coverColor: "#123456",
        coverAccent: "#abcdef",
        allowOnlineReading: "on",
        purchasable: "on",
        subscriptionEligible: "on",
        ...o,
      });

    it("saves validated metadata and records which fields changed", async () => {
      const id = await newDraft("Edit me");
      asAdmin();
      expect(await actions.saveBookMetadataAction(null, meta(id))).toMatchObject({ ok: true });
      const b = await bookRow(id);
      expect(b).toMatchObject({ title: "Edited Title", slug: "edited-title", priceCents: 499, currency: "USD", subtitle: null, featured: false, allowEpubDownload: false });
      const log = (await auditFor(id)).find((a) => a.action === "book.updated")!;
      expect(log.details.fields).toEqual(expect.arrayContaining(["title", "slug", "priceCents"]));
      expect(log.actorId).toBe(people.admin.id);
    });

    it("explains invalid input field by field and changes nothing", async () => {
      const id = await newDraft("Validate me");
      asAdmin();
      const before = await bookRow(id);
      const r = await actions.saveBookMetadataAction(null, meta(id, { title: "", slug: "Bad Slug!", price: "-3", currency: "dollars", language: "english", coverColor: "red", publishedOn: "yesterday" }));
      expect(r?.ok).toBe(false);
      expect(Object.keys(r!.fields!).sort()).toEqual(["coverColor", "currency", "language", "price", "publishedOn", "slug", "title"]);
      expect(await bookRow(id)).toEqual(before);
      const taken = await actions.saveBookMetadataAction(null, meta(id, { slug: "edited-title" }));
      expect(taken?.fields?.slug).toMatch(/already uses/);
    });

    it("won't publish an incomplete book and says why", async () => {
      const id = await newDraft("Not ready");
      asAdmin();
      const r = await actions.changeBookStatusAction(null, form({ bookId: id, status: "published" }));
      expect(r?.ok).toBe(false);
      expect(r?.message).toMatch(/short description/);
      expect(r?.message).toMatch(/Upload an EPUB or PDF/);
      expect((await bookRow(id)).status).toBe("draft");
    });

    it("keeps published books complete and their URLs stable", async () => {
      const id = await readyDraft("Live Book");
      asAdmin();
      await books.setBookStatus(people.admin as never, id, "published");
      const b = await bookRow(id);
      const slugChange = await actions.saveBookMetadataAction(null, meta(id, { slug: "a-new-slug", title: b.title }));
      expect(slugChange?.fields?.slug).toMatch(/can’t change/);
      const emptied = await actions.saveBookMetadataAction(null, meta(id, { slug: b.slug, description: "" }));
      expect(emptied?.message).toMatch(/must stay complete/);
      const lastFile = await upload(id, "epub", epub, "", { method: "DELETE" });
      expect(lastFile.status).toBe(400);
      expect((await lastFile.json()).error).toMatch(/at least one file/);
    });

    it("refuses to unpublish a book readers own, suggesting archive, and never deletes it", async () => {
      const id = await readyDraft("Owned Book");
      asAdmin();
      await books.setBookStatus(people.admin as never, id, "published");
      expect(await actions.grantBookAction(null, form({ userId: people.reader.id, bookId: id }))).toMatchObject({ ok: true });
      const r = await actions.changeBookStatusAction(null, form({ bookId: id, status: "draft" }));
      expect(r?.message).toMatch(/Archive it instead/);
      expect(await actions.deleteBookAction(null, form({ bookId: id, confirm: "delete" }))).toMatchObject({ ok: false, message: expect.stringMatching(/Only drafts/) });
      expect((await bookRow(id)).status).toBe("published");
    });

    it("deletes an unsold draft with its stored files after confirmation", async () => {
      const id = await readyDraft("Throwaway");
      const [f] = await db.select().from(s.bookFiles).where(eq(s.bookFiles.bookId, id));
      asAdmin();
      expect(await actions.deleteBookAction(null, form({ bookId: id, confirm: "nope" }))).toMatchObject({ ok: false });
      const done = await actions.deleteBookAction(null, form({ bookId: id, confirm: "delete" })).catch((e) => e);
      expect(String(done.digest)).toMatch(/NEXT_REDIRECT.*\/admin\/books\?deleted=1/);
      expect(await bookRow(id)).toBeUndefined();
      expect(await storage().get(f.storageKey)).toBeNull();
      expect((await auditFor(id)).map((a) => a.action)).toContain("book.deleted");
    });

    it("manages contributors and categories, refusing to delete ones still in use", async () => {
      const id = await newDraft("Credits");
      asAdmin();
      expect(await actions.saveContributorAction(null, form({ name: "Rowan Ellery", slug: "", bio: "Writes almanacs." }))).toMatchObject({ ok: true });
      expect(await actions.saveContributorAction(null, form({ name: "Rowan Ellery", slug: "rowan-ellery", bio: "" }))).toMatchObject({ ok: false, fields: { slug: expect.any(String) } });
      expect(await actions.saveGenreAction(null, form({ name: "Folk Tales", slug: "" }))).toMatchObject({ ok: true });
      const [c] = await db.select().from(s.contributors).where(eq(s.contributors.slug, "rowan-ellery"));
      const [g] = await db.select().from(s.genres).where(eq(s.genres.slug, "folk-tales"));
      expect(await actions.saveBookCreditsAction(null, form({ bookId: id, contributorId: [c.id, c.id], role: ["author", "author"] }))).toMatchObject({ ok: false, message: expect.stringMatching(/twice/) });
      expect(await actions.saveBookCreditsAction(null, form({ bookId: id, contributorId: [c.id, c.id], role: ["author", "translator"] }))).toMatchObject({ ok: true });
      expect(await actions.saveBookGenresAction(null, form({ bookId: id, genreId: [g.id] }))).toMatchObject({ ok: true });
      expect(await actions.deleteContributorAction(null, form({ id: c.id }))).toMatchObject({ ok: false, message: expect.stringMatching(/credited on 1 book/) });
      expect(await actions.deleteGenreAction(null, form({ id: g.id }))).toMatchObject({ ok: false, message: expect.stringMatching(/used by 1 book/) });
      await actions.saveBookCreditsAction(null, form({ bookId: id }));
      expect(await actions.deleteContributorAction(null, form({ id: c.id }))).toMatchObject({ ok: true });
    });
  });

  // ─── Preview boundaries ──────────────────────────────────────────────────────────────────

  describe("free preview settings", () => {
    it("validates boundaries against the uploaded files and reports what readers get", async () => {
      const id = await readyDraft("Preview Book");
      expect((await upload(id, "pdf", pdf, "p.pdf")).status).toBe(201);
      const files = await db.select().from(s.bookFiles).where(eq(s.bookFiles.bookId, id));
      const sections = (files.find((f) => f.format === "epub")!.manifest as { chapters: unknown[] }).chapters.length;
      const pages = (files.find((f) => f.format === "pdf")!.manifest as { pageCount: number }).pageCount;
      asAdmin();
      expect(await actions.saveBookPreviewAction(null, form({ bookId: id, mode: "percent", percent: "150" }))).toMatchObject({ ok: false, fields: { percent: expect.stringMatching(/at most 100/) } });
      expect(await actions.saveBookPreviewAction(null, form({ bookId: id, mode: "chapters", chapters: String(sections + 1) }))).toMatchObject({ ok: false, fields: { chapters: expect.any(String) } });
      const bad = await actions.saveBookPreviewAction(null, form({ bookId: id, mode: "manual", chapterNumber: String(sections + 1), page: String(pages + 5) }));
      expect(bad?.fields).toMatchObject({ chapterIndex: expect.stringMatching(/sections/), page: expect.stringMatching(/pages/) });
      expect(await actions.saveBookPreviewAction(null, form({ bookId: id, mode: "bogus" }))).toMatchObject({ ok: false });

      const ok = await actions.saveBookPreviewAction(null, form({ bookId: id, mode: "manual", chapterNumber: "2", blockIndex: "", page: "3" }));
      expect(ok?.ok).toBe(true);
      expect(ok?.message).toMatch(/EPUB: 2 of \d+ sections in full/);
      expect(ok?.message).toMatch(/PDF: pages 1–3 of/);
      expect(await bookRow(id)).toMatchObject({ previewMode: "manual", previewManual: { chapterIndex: 1, page: 3 } });

      const none = await actions.saveBookPreviewAction(null, form({ bookId: id, mode: "percent", percent: "0" }));
      expect(none?.message).toMatch(/won’t see any free preview/);
      expect((await auditFor(id)).filter((a) => a.action === "book.preview_set")).toHaveLength(2);
    });

    it("the reading API enforces the boundary the admin set", async () => {
      const id = await readyDraft("Bounded");
      asAdmin();
      await books.setBookStatus(people.admin as never, id, "published");
      await actions.saveBookPreviewAction(null, form({ bookId: id, mode: "chapters", chapters: "1" }));
      asReader();
      const info = await (await infoRoute.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }))).json();
      const statuses = info.epub.chapters.map((c: { status: string }) => c.status);
      expect(statuses[0]).toBe("full");
      expect(statuses.slice(1).every((x: string) => x === "locked")).toBe(true);
    });
  });

  // ─── Access records and plans ────────────────────────────────────────────────────────────

  describe("access records without payments", () => {
    it("grants, revokes and restores book access, unlocking the book only while granted", async () => {
      const id = await readyDraft("Granted Book");
      asAdmin();
      expect(await actions.grantBookAction(null, form({ userId: people.other.id, bookId: id }))).toMatchObject({ ok: false, message: expect.stringMatching(/Drafts can’t be granted/) });
      await books.setBookStatus(people.admin as never, id, "published");
      await db.update(s.books).set({ priceCents: 999, previewMode: "percent", previewPercent: 10 }).where(eq(s.books.id, id));
      expect(await actions.grantBookAction(null, form({ userId: people.other.id, bookId: id }))).toMatchObject({ ok: true });
      expect(await actions.grantBookAction(null, form({ userId: people.other.id, bookId: id }))).toMatchObject({ ok: false, message: expect.stringMatching(/already has/) });
      const [ent] = await db.select().from(s.entitlements).where(and(eq(s.entitlements.userId, people.other.id), eq(s.entitlements.bookId, id)));
      expect(ent).toMatchObject({ source: "grant", orderId: null, revokedAt: null });

      const level = async () => {
        state.viewer = people.other;
        const r = await (await infoRoute.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }))).json();
        asAdmin();
        return r.access.level;
      };
      expect(await level()).toBe("full");
      expect(await actions.setEntitlementAction(null, form({ entitlementId: ent.id, revoke: "1", userId: people.other.id }))).toMatchObject({ ok: true });
      expect(await level()).toBe("preview");
      expect(await actions.setEntitlementAction(null, form({ entitlementId: ent.id, revoke: "0", userId: people.other.id }))).toMatchObject({ ok: true });
      expect(await level()).toBe("full");
      expect((await auditFor(ent.id)).map((a) => a.action)).toEqual(expect.arrayContaining(["entitlement.granted", "entitlement.revoked", "entitlement.restored"]));
      expect(await db.select().from(s.orders)).toHaveLength(0);
    });

    it("manages plans and manual memberships, which never contact a payment provider", async () => {
      asAdmin();
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      expect(await actions.savePlanAction(null, form({ name: "Reading Room", slug: "", description: "All eligible books.", price: "0", currency: "USD", interval: "month", scope: "all_eligible", active: "on" }))).toMatchObject({ ok: false, fields: { price: expect.any(String) } });
      expect(await actions.savePlanAction(null, form({ name: "Reading Room", slug: "", description: "All eligible books.", price: "7.99", currency: "USD", interval: "month", scope: "all_eligible", active: "on", includesNewReleases: "on" }))).toMatchObject({ ok: true });
      const [plan] = await db.select().from(s.subscriptionPlans).where(eq(s.subscriptionPlans.slug, "reading-room"));
      expect(plan).toMatchObject({ priceCents: 799, providerPriceRef: null, active: true });

      expect(await actions.addMembershipAction(null, form({ userId: people.reader.id, planId: plan.id, periodEnd: "2001-01-01" }))).toMatchObject({ ok: false, fields: { periodEnd: expect.stringMatching(/future/) } });
      const end = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
      expect(await actions.addMembershipAction(null, form({ userId: people.reader.id, planId: plan.id, periodEnd: end }))).toMatchObject({ ok: true });
      const [sub] = await db.select().from(s.subscriptions).where(eq(s.subscriptions.userId, people.reader.id));
      expect(sub).toMatchObject({ provider: "manual", providerRef: null, status: "active" });

      const id = await readyDraft("Member Book");
      await books.setBookStatus(people.admin as never, id, "published");
      await db.update(s.books).set({ priceCents: 500, previewPercent: 10 }).where(eq(s.books.id, id));
      asReader();
      expect((await (await infoRoute.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }))).json()).access.level).toBe("full");
      asAdmin();
      expect(await actions.endMembershipAction(null, form({ subscriptionId: sub.id, userId: people.reader.id }))).toMatchObject({ ok: true });
      asReader();
      expect((await (await infoRoute.GET(new Request(`${ORIGIN}/x`), params({ bookId: id }))).json()).access.level).toBe("preview");
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();

      // Memberships from a payment provider can't be edited by hand.
      const [paid] = await asPaymentEvent(db, (tx) => tx.insert(s.subscriptions).values({ userId: people.other.id, planId: plan.id, status: "active", provider: "stripe", providerRef: "sub_123" }).returning());
      asAdmin();
      expect(await actions.endMembershipAction(null, form({ subscriptionId: paid.id }))).toMatchObject({ ok: false, message: expect.stringMatching(/Only manually added/) });
    });

    it("the overview counts books and readers", async () => {
      const { libraryStats } = await import("@/server/admin/members");
      const st = await libraryStats();
      expect(st.users.admins).toBe(1);
      expect(st.users.total).toBeGreaterThanOrEqual(3);
      expect(st.books.draft + st.books.published + st.books.archived).toBe((await db.select().from(s.books)).length);
      expect(st.recentActions.length).toBeGreaterThan(0);
    });
  });
});
