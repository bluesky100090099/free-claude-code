/**
 * Stage 7 admin commerce: order and membership views, sandbox refunds and sales totals.
 * Admins can look and ask for refunds; they can never mark anything as paid.
 */
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleEpub } from "../../scripts/fixtures/sample-epub";
import { testHeaders } from "../support/next-headers";
import { insertUser } from "./users";

type V = { id: string; email: string; name: string; role: "reader" | "admin"; emailVerified: boolean; hemisphere: null; sessionId: string; twoFactorEnabled: boolean; secondFactor: boolean };
const state = vi.hoisted(() => ({ viewer: null as V | null }));
vi.mock("@/server/auth/viewer", () => ({
  getCurrentUser: async () => state.viewer,
  getCurrentUserId: async () => state.viewer?.id ?? null,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const enabled = process.env.INTEGRATION === "1";
const HOST = "localhost:3000";

describe.skipIf(!enabled)("admin commerce", async () => {
  const { db } = await import("@/server/db/client");
  const s = await import("@/server/db/schema");
  const { storage } = await import("@/server/storage");
  const { buildEpubManifest, openEpub } = await import("@/server/content/epub");
  const checkout = await import("@/server/payments/checkout");
  const commerce = await import("@/server/admin/commerce");
  const actions = await import("@/app/admin/actions");
  const infoRoute = await import("@/app/api/read/[bookId]/info/route");
  const downloadRoute = await import("@/app/api/read/[bookId]/download/route");

  const people = {} as Record<"admin" | "reader", V>;
  const ids = {} as Record<"book" | "plan", string>;
  const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) }) as never;
  const form = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };
  const as = (v: V | null) => (state.viewer = v);
  const level = async (bookId: string) => (await (await infoRoute.GET(new Request("http://localhost/x"), params({ bookId }))).json()).access?.level;
  const refOf = (url: string) => url.split("/").pop()!;
  const orderRow = async (id: string) => (await db.select().from(s.orders).where(eq(s.orders.id, id)))[0];
  const auditFor = async (id: string) => db.select().from(s.adminAuditLog).where(eq(s.adminAuditLog.targetId, id));

  async function buy(userId: string) {
    const c = await checkout.startBookCheckout(userId, ids.book, HOST);
    await checkout.simulateSandboxCheckout(userId, refOf(c.url), "success", HOST);
    return c.orderId;
  }

  beforeAll(async () => {
    await db.execute(sql`truncate table users, publishers, books, book_files, subscription_plans, orders, payment_events, admin_audit_log, rate_limits restart identity cascade`);
    const [pub] = await db.insert(s.publishers).values({ name: "Shop Press", slug: "shop-press" }).returning();
    const [book] = await db
      .insert(s.books)
      .values({ publisherId: pub.id, slug: "sold", title: "Sold Book", description: "d", currency: "USD", status: "published", priceCents: 1250, allowEpubDownload: true, previewMode: "percent", previewPercent: 20 })
      .returning();
    ids.book = book.id;
    const bytes = await buildSampleEpub({ title: "Sold" });
    const key = `books/${crypto.randomUUID()}/file.epub`;
    await storage().put(key, bytes, "application/epub+zip");
    await db.insert(s.bookFiles).values({ bookId: book.id, format: "epub", storageKey: key, sizeBytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex"), originalFilename: "s.epub", manifest: await buildEpubManifest(await openEpub(bytes)) });
    const [plan] = await db.insert(s.subscriptionPlans).values({ slug: "monthly", name: "Monthly", priceCents: 899 }).returning();
    ids.plan = plan.id;
    for (const [k, role] of [["admin", "admin"], ["reader", "reader"]] as const) {
      const email = `${k}@shop.invalid`;
      const id = await insertUser(db as never, email, role);
      people[k] = { id, email, name: k, role, emailVerified: true, hemisphere: null, sessionId: crypto.randomUUID(), twoFactorEnabled: true, secondFactor: true };
    }
  });

  beforeEach(async () => {
    await db.execute(sql`truncate table rate_limits`);
    testHeaders.set("host", HOST);
    as(null);
  });

  it("readers and visitors can't refund; the admin refund is logged and removes access", async () => {
    as(people.reader);
    const orderId = await buy(people.reader.id);
    expect(await level(ids.book)).toBe("full");
    expect((await downloadRoute.GET(new Request("http://localhost/x?format=epub"), params({ bookId: ids.book }))).status).toBe(200);

    for (const who of [null, people.reader]) {
      as(who);
      expect(await actions.refundOrderAction(null, form({ orderId, confirm: "refund" }))).toMatchObject({ ok: false, message: "You don’t have permission to do that." });
    }
    expect(await orderRow(orderId)).toMatchObject({ status: "paid" });

    as(people.admin);
    expect(await actions.refundOrderAction(null, form({ orderId, confirm: "yes" }))).toMatchObject({ ok: false, fields: { confirm: expect.any(String) } });
    expect(await orderRow(orderId)).toMatchObject({ status: "paid" });
    expect(await actions.refundOrderAction(null, form({ orderId, confirm: "refund" }))).toMatchObject({ ok: true });
    expect(await orderRow(orderId)).toMatchObject({ status: "refunded" });

    const [log] = await auditFor(orderId);
    expect(log).toMatchObject({ action: "order.refunded", actorId: people.admin.id, targetType: "order" });
    expect(log.details).toMatchObject({ provider: "sandbox", totalCents: 1250, currency: "USD", downloadsBeforeRefund: 1 });

    as(people.reader);
    expect(await level(ids.book)).toBe("preview");

    // A second refund of the same order is refused and changes nothing.
    as(people.admin);
    expect(await actions.refundOrderAction(null, form({ orderId, confirm: "refund" }))).toMatchObject({ ok: false, message: expect.stringMatching(/Only paid orders/) });
    expect(await auditFor(orderId)).toHaveLength(1);
  });

  it("refuses unpaid orders, unknown orders, and sandbox refunds off the local host", async () => {
    as(people.reader);
    const pending = await checkout.startBookCheckout(people.reader.id, ids.book, HOST);
    as(people.admin);
    expect(await actions.refundOrderAction(null, form({ orderId: pending.orderId, confirm: "refund" }))).toMatchObject({ ok: false, message: expect.stringMatching(/Only paid orders/) });
    expect(await actions.refundOrderAction(null, form({ orderId: crypto.randomUUID(), confirm: "refund" }))).toMatchObject({ ok: false, message: "Order not found." });

    // Finish the pending purchase, then try to refund from a public host.
    as(people.reader);
    await checkout.simulateSandboxCheckout(people.reader.id, refOf(pending.url), "success", HOST);
    as(people.admin);
    testHeaders.set("host", "library.example.com");
    expect(await actions.refundOrderAction(null, form({ orderId: pending.orderId, confirm: "refund" }))).toMatchObject({ ok: false, message: expect.stringMatching(/local development server/) });
    expect(await orderRow(pending.orderId)).toMatchObject({ status: "paid" });
  });

  it("no admin action or direct write can mark an order or membership as paid", async () => {
    const buyer = await insertUser(db as never, "pending@shop.invalid");
    const c = await checkout.startBookCheckout(buyer, ids.book, HOST);
    const exported = Object.keys(actions).filter((k) => /paid|markpaid|activate|confirm/i.test(k));
    expect(exported).toEqual([]);
    // Even code running with the app's own database access is refused by the payment guard.
    await expect(db.update(s.orders).set({ status: "paid", paidAt: new Date() }).where(eq(s.orders.id, c.orderId))).rejects.toThrow();
    const m = await checkout.startMembershipCheckout(buyer, ids.plan, HOST);
    await expect(db.update(s.subscriptions).set({ status: "active" }).where(eq(s.subscriptions.id, m.subscriptionId))).rejects.toThrow();
    expect(await orderRow(c.orderId)).toMatchObject({ status: "pending" });
  });

  it("lists orders and memberships with details and payment events", async () => {
    const list = await commerce.listOrders();
    expect(list.total).toBeGreaterThan(0);
    expect(list.rows.every((r) => r.title === "Sold Book")).toBe(true);
    expect((await commerce.listOrders({ status: "refunded" })).rows.every((r) => r.status === "refunded")).toBe(true);
    const refunded = (await commerce.listOrders({ status: "refunded" })).rows[0];
    const d = await commerce.orderDetail(refunded.id);
    expect(d!.items).toHaveLength(1);
    expect(d!.events.map((e) => e.type).sort()).toEqual(["checkout.paid", "order.refunded"]);
    expect(await commerce.orderDetail("not-a-uuid")).toBeNull();

    // A sandbox membership, activated by a signed event.
    const member = await insertUser(db as never, "member@shop.invalid");
    const m = await checkout.startMembershipCheckout(member, ids.plan, HOST);
    await checkout.simulateSandboxCheckout(member, refOf(m.url), "success", HOST);
    const md = await commerce.membershipDetail(m.subscriptionId);
    expect(md!.sub.status).toBe("active");
    expect(md!.events.map((e) => e.type)).toContain("membership.activated");
    expect((await commerce.listMemberships({ status: "active" })).rows.map((r) => r.id)).toContain(m.subscriptionId);
  });

  it("sales totals keep sandbox activity apart from real income", async () => {
    const t = await commerce.salesTotals();
    expect(t.real).toEqual({ bookSales: [], bookSalesLast30Days: [], refunds: [], membershipPayments: [], liveBilledMembers: 0 });
    // Two paid orders (one later refunded) at 12.50, one membership at 8.99.
    expect(t.test.bookSales).toEqual([{ currency: "USD", cents: 2500, count: 2 }]);
    expect(t.test.refunds).toEqual([{ currency: "USD", cents: 1250, count: 1 }]);
    expect(t.test.membershipPayments).toEqual([{ currency: "USD", cents: 899, count: 1 }]);
    expect(t.test.liveBilledMembers).toBe(1);
    const [ent] = await db.select().from(s.entitlements).where(and(eq(s.entitlements.userId, people.reader.id), eq(s.entitlements.bookId, ids.book)));
    expect(ent.revokedAt).toBeNull(); // the second purchase is still owned
  });

  it("a buyer keeps reading and downloading a book after it is archived", async () => {
    const { personalLibrary } = await import("@/server/account/library");
    as(people.reader);
    expect((await personalLibrary(people.reader.id)).downloads.map((d) => d.book.id)).toEqual([ids.book]);
    await db.update(s.books).set({ status: "archived" }).where(eq(s.books.id, ids.book));
    try {
      expect(await level(ids.book)).toBe("full");
      expect((await personalLibrary(people.reader.id)).downloads.map((d) => d.book.id)).toEqual([ids.book]);
      expect((await downloadRoute.GET(new Request("http://localhost/x?format=epub"), params({ bookId: ids.book }))).status).toBe(200);
      // Someone who never bought it can't buy it now.
      const other = await insertUser(db as never, "late@shop.invalid");
      await expect(checkout.startBookCheckout(other, ids.book, HOST)).rejects.toThrow();
    } finally {
      await db.update(s.books).set({ status: "published" }).where(eq(s.books.id, ids.book));
    }
  });
});
