/**
 * Stage 7: purchases, memberships, refunds and downloads against the test database.
 * Payments go through the local sandbox; every unlock must come from a signed event.
 */
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleEpub } from "../../scripts/fixtures/sample-epub";
import { asPaymentEvent, insertUser } from "./users";

const viewer = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/server/auth/viewer", () => ({ getCurrentUserId: async () => viewer.userId, getCurrentUser: async () => null }));

const enabled = process.env.INTEGRATION === "1";
const HOST = "localhost:3000";
const DAY = 86_400_000;

describe.skipIf(!enabled)("purchases, memberships and downloads", async () => {
  const { db } = await import("@/server/db/client");
  const s = await import("@/server/db/schema");
  const { storage } = await import("@/server/storage");
  const { buildEpubManifest, openEpub } = await import("@/server/content/epub");
  const checkout = await import("@/server/payments/checkout");
  const { signPayload, SIGNATURE_HEADER } = await import("@/server/payments/signing");
  const { signedSandboxEvent } = await import("@/server/payments/sandbox");
  const { sandboxStatus, paymentConfigProblems } = await import("@/server/payments/config");
  const { productionConfigProblems } = await import("@/server/config/production");
  const webhookRoute = await import("@/app/api/payments/webhook/[provider]/route");
  const infoRoute = await import("@/app/api/read/[bookId]/info/route");
  const downloadRoute = await import("@/app/api/read/[bookId]/download/route");

  const ids = {} as Record<"pub" | "paid" | "free" | "membersOnly" | "draft" | "plan" | "buyer" | "member" | "other", string>;
  const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) }) as never;
  const as = (id: string | null) => (viewer.userId = id);
  const level = async (bookId: string) => (await (await infoRoute.GET(new Request("http://localhost/x"), params({ bookId }))).json()).access?.level;
  const download = (bookId: string, format: string) => downloadRoute.GET(new Request(`http://localhost/x?format=${format}`), params({ bookId }));
  const webhook = (body: string, signature: string | null, host = "localhost:3000") =>
    webhookRoute.POST(
      new Request("http://localhost/api/payments/webhook/sandbox", {
        method: "POST",
        headers: { "content-type": "application/json", host, ...(signature ? { [SIGNATURE_HEADER]: signature } : {}) },
        body,
      }),
      params({ provider: "sandbox" }),
    );
  const orderRow = async (id: string) => (await db.select().from(s.orders).where(eq(s.orders.id, id)))[0];
  const subRow = async (id: string) => (await db.select().from(s.subscriptions).where(eq(s.subscriptions.id, id)))[0];
  const refOf = (url: string) => url.split("/").pop()!;

  async function attachEpub(bookId: string) {
    const bytes = await buildSampleEpub({ title: "Test" });
    const key = `books/${crypto.randomUUID()}/file.epub`;
    await storage().put(key, bytes, "application/epub+zip");
    await db.insert(s.bookFiles).values({
      bookId,
      format: "epub",
      storageKey: key,
      sizeBytes: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      originalFilename: "t.epub",
      manifest: await buildEpubManifest(await openEpub(bytes)),
    });
  }

  beforeAll(async () => {
    await db.execute(sql`truncate table users, publishers, books, book_files, subscription_plans, orders, payment_events, rate_limits restart identity cascade`);
    const [pub] = await db.insert(s.publishers).values({ name: "Pay Press", slug: "pay-press" }).returning();
    const base = { publisherId: pub.id, description: "d", currency: "USD", status: "published" as const, previewMode: "percent" as const, previewPercent: 20 };
    const rows = await db
      .insert(s.books)
      .values([
        { ...base, slug: "paid", title: "Paid Book", priceCents: 999, allowEpubDownload: true },
        { ...base, slug: "free", title: "Free Book", priceCents: 0, allowEpubDownload: true, allowPdfDownload: false },
        { ...base, slug: "members-only", title: "Members Only", priceCents: 1099, purchasable: false, allowEpubDownload: true },
        { ...base, slug: "draft", title: "Draft", priceCents: 500, status: "draft" },
      ])
      .returning();
    [ids.paid, ids.free, ids.membersOnly, ids.draft] = rows.map((r) => r.id);
    for (const id of [ids.paid, ids.free, ids.membersOnly]) await attachEpub(id);
    const [plan] = await db.insert(s.subscriptionPlans).values({ slug: "monthly", name: "Monthly", priceCents: 799, allowsDownloads: false }).returning();
    ids.plan = plan.id;
    ids.buyer = await insertUser(db as never, "buyer@pay.invalid");
    ids.member = await insertUser(db as never, "member@pay.invalid");
    ids.other = await insertUser(db as never, "other@pay.invalid");
  });

  beforeEach(async () => {
    await db.execute(sql`truncate table rate_limits`);
    as(null);
  });

  describe("where the sandbox may run", () => {
    const local = { PAYMENTS_PROVIDER: "sandbox", SANDBOX_WEBHOOK_SECRET: "x".repeat(32), APP_URL: "http://localhost:3000", BETTER_AUTH_URL: "http://localhost:3000" };
    it("only with every local-only condition met", () => {
      expect(sandboxStatus("localhost:3000", local)).toEqual({ enabled: true });
      expect(sandboxStatus("127.0.0.1", local).enabled).toBe(true);
      expect(sandboxStatus("[::1]:3000", local).enabled).toBe(true);
      expect(sandboxStatus("localhost", { ...local, PAYMENTS_PROVIDER: "none" }).enabled).toBe(false);
      expect(sandboxStatus("localhost", { ...local, PAYMENTS_PROVIDER: undefined }).enabled).toBe(false);
      expect(sandboxStatus("localhost", { ...local, SANDBOX_WEBHOOK_SECRET: "short" }).enabled).toBe(false);
      expect(sandboxStatus("localhost", { ...local, APP_URL: "https://books.example.com" }).enabled).toBe(false);
      expect(sandboxStatus("localhost", { ...local, BETTER_AUTH_URL: "https://books.example.com" }).enabled).toBe(false);
      expect(sandboxStatus("localhost", { ...local, VERCEL: "1" }).enabled).toBe(false);
      expect(sandboxStatus("books.example.com", local).enabled).toBe(false);
      expect(sandboxStatus("localhost.evil.example", local).enabled).toBe(false);
      expect(sandboxStatus(null, local).enabled).toBe(false);
    });

    it("a public production deployment refuses the sandbox and unknown providers", () => {
      const prod = { NODE_ENV: "production", APP_URL: "https://books.example.com", BETTER_AUTH_URL: "https://books.example.com", BETTER_AUTH_SECRET: "s".repeat(40), EMAIL_DRIVER: "resend", RESEND_API_KEY: "re_x", EMAIL_FROM: "a@b.c" };
      expect(productionConfigProblems(prod)).toEqual([]);
      expect(productionConfigProblems({ ...prod, PAYMENTS_PROVIDER: "sandbox" }).join(" ")).toMatch(/sandbox is for local development only/);
      expect(paymentConfigProblems({ PAYMENTS_PROVIDER: "stripe" })[0]).toMatch(/not a supported/);
    });

    it("with checkout closed, no checkout can start and the webhook is 404", async () => {
      vi.stubEnv("PAYMENTS_PROVIDER", "none");
      try {
        await expect(checkout.startBookCheckout(ids.buyer, ids.paid, HOST)).rejects.toThrow(/isn’t open yet/);
        await expect(checkout.startMembershipCheckout(ids.buyer, ids.plan, HOST)).rejects.toThrow(/isn’t open yet/);
        const { body, signature } = signedSandboxEvent({ type: "checkout.failed", orderId: crypto.randomUUID(), ref: "x" });
        expect((await webhook(body, signature)).status).toBe(404);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("requests that don't arrive on a local host are refused", async () => {
      await expect(checkout.startBookCheckout(ids.buyer, ids.paid, "books.example.com")).rejects.toThrow(/isn’t open yet/);
      const { body, signature } = signedSandboxEvent({ type: "checkout.failed", orderId: crypto.randomUUID(), ref: "x" });
      expect((await webhook(body, signature, "books.example.com")).status).toBe(404);
    });
  });

  describe("buying a book", () => {
    it("unlocks only after a valid signed event; returning from checkout unlocks nothing", async () => {
      as(ids.buyer);
      expect(await level(ids.paid)).toBe("preview");
      const { url, orderId } = await checkout.startBookCheckout(ids.buyer, ids.paid, HOST);
      expect(url).toMatch(/^\/checkout\/sandbox\/cs_sbx_/);
      expect(await orderRow(orderId)).toMatchObject({ status: "pending", totalCents: 999, currency: "USD", provider: "sandbox" });

      // A second click resumes the same checkout.
      expect((await checkout.startBookCheckout(ids.buyer, ids.paid, HOST)).orderId).toBe(orderId);

      // The return page only reads status.
      expect(await checkout.checkoutStatus(ids.buyer, { order: orderId })).toMatchObject({ status: "pending" });
      expect(await level(ids.paid)).toBe("preview");

      // Another reader can't see or drive this checkout.
      expect(await checkout.checkoutStatus(ids.other, { order: orderId })).toBeNull();
      expect(await checkout.sandboxCheckoutFor(ids.other, refOf(url))).toBeNull();
      await expect(checkout.simulateSandboxCheckout(ids.other, refOf(url), "success", HOST)).rejects.toThrow(/not found/);

      expect(await checkout.simulateSandboxCheckout(ids.buyer, refOf(url), "success", HOST)).toEqual({ outcome: "processed" });
      expect(await orderRow(orderId)).toMatchObject({ status: "paid" });
      expect(await level(ids.paid)).toBe("full");
      as(ids.other);
      expect(await level(ids.paid)).toBe("preview");

      // Buying it again is refused.
      await expect(checkout.startBookCheckout(ids.buyer, ids.paid, HOST)).rejects.toThrow(/already in your library/);
      await expect(checkout.simulateSandboxCheckout(ids.buyer, refOf(url), "success", HOST)).rejects.toThrow(/already finished/);
    });

    it("forged, malformed, expired and replayed events change nothing", async () => {
      const { orderId, url } = await checkout.startBookCheckout(ids.other, ids.paid, HOST);
      const ref = refOf(url);
      const paid = { type: "checkout.paid" as const, orderId, ref, amountCents: 999, currency: "USD" };
      const body = JSON.stringify({ id: `evt_forged_${crypto.randomUUID()}`, created: Math.floor(Date.now() / 1000), data: paid });

      expect((await webhook(body, null)).status).toBe(400);
      expect((await webhook(body, signPayload("not-the-real-secret-0123456789abcdef", body))).status).toBe(400);
      expect((await webhook(body, "t=abc,v1=zz")).status).toBe(400);
      const old = Math.floor(Date.now() / 1000) - 3600;
      expect((await webhook(body, signPayload(process.env.SANDBOX_WEBHOOK_SECRET!, body, old))).status).toBe(400);
      // A valid signature over a different body doesn't carry over.
      const other = signedSandboxEvent({ ...paid, amountCents: 1 });
      expect((await webhook(body, other.signature)).status).toBe(400);
      expect(await db.select().from(s.paymentEvents).where(sql`${s.paymentEvents.payload}->'data'->>'orderId' = ${orderId}`)).toHaveLength(0);
      expect((await orderRow(orderId)).status).toBe("pending");

      // Wrong amount, wrong currency, wrong reference: recorded as rejected, nothing unlocked.
      for (const [data, reason] of [
        [{ ...paid, amountCents: 1 }, "amount_mismatch"],
        [{ ...paid, currency: "EUR" }, "amount_mismatch"],
        [{ ...paid, ref: "cs_sbx_other" }, "order_reference_mismatch"],
      ] as const) {
        const e = signedSandboxEvent(data);
        const res = await webhook(e.body, e.signature);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ outcome: "rejected", reason });
      }
      expect((await orderRow(orderId)).status).toBe("pending");
      as(ids.other);
      expect(await level(ids.paid)).toBe("preview");

      // A valid event applies once; replaying the same event id is a no-op.
      const good = signedSandboxEvent(paid);
      expect(await (await webhook(good.body, good.signature)).json()).toEqual({ outcome: "processed" });
      expect(await (await webhook(good.body, good.signature)).json()).toEqual({ outcome: "duplicate" });
      expect(await db.select().from(s.entitlements).where(and(eq(s.entitlements.userId, ids.other), eq(s.entitlements.bookId, ids.paid)))).toHaveLength(1);
      expect(await level(ids.paid)).toBe("full");
    });

    it("failed, cancelled and expired checkouts unlock nothing", async () => {
      const reader = await insertUser(db as never, "unlucky@pay.invalid");
      as(reader);
      const a = await checkout.startBookCheckout(reader, ids.paid, HOST);
      await checkout.simulateSandboxCheckout(reader, refOf(a.url), "failure", HOST);
      expect((await orderRow(a.orderId)).status).toBe("failed");
      const b = await checkout.startBookCheckout(reader, ids.paid, HOST);
      expect(b.orderId).not.toBe(a.orderId);
      await checkout.simulateSandboxCheckout(reader, refOf(b.url), "cancel", HOST);
      expect((await orderRow(b.orderId)).status).toBe("canceled");
      // A paid event after the checkout closed is rejected.
      const late = signedSandboxEvent({ type: "checkout.paid", orderId: b.orderId, ref: refOf(b.url), amountCents: 999, currency: "USD" });
      expect(await (await webhook(late.body, late.signature)).json()).toMatchObject({ outcome: "rejected", reason: "order_not_pending:canceled" });

      const c = await checkout.startBookCheckout(reader, ids.paid, HOST, new Date(Date.now() - 31 * 60_000));
      await expect(checkout.simulateSandboxCheckout(reader, refOf(c.url), "success", HOST)).rejects.toThrow(/expired/);
      await checkout.expireStaleCheckouts();
      expect((await orderRow(c.orderId)).status).toBe("canceled");
      expect(await level(ids.paid)).toBe("preview");
    });

    it("refuses drafts, unknown books, books not sold individually and free books", async () => {
      await expect(checkout.startBookCheckout(ids.buyer, ids.draft, HOST)).rejects.toThrow(/isn’t available/);
      await expect(checkout.startBookCheckout(ids.buyer, crypto.randomUUID(), HOST)).rejects.toThrow(/isn’t available/);
      await expect(checkout.startBookCheckout(ids.buyer, ids.membersOnly, HOST)).rejects.toThrow(/isn’t sold individually/);
      await expect(checkout.startBookCheckout(ids.buyer, ids.free, HOST)).rejects.toThrow(/free/);
    });

    it("the database refuses paid state that didn't come from a payment event", async () => {
      const { orderId } = await checkout.startBookCheckout(ids.member, ids.paid, HOST);
      await expect(db.update(s.orders).set({ status: "paid" }).where(eq(s.orders.id, orderId))).rejects.toThrow();
      await expect(db.insert(s.orders).values({ userId: ids.member, provider: "sandbox", status: "paid", totalCents: 1, currency: "USD" })).rejects.toThrow();
      await expect(db.insert(s.entitlements).values({ userId: ids.member, bookId: ids.paid, source: "purchase" })).rejects.toThrow();
      await expect(db.insert(s.subscriptions).values({ userId: ids.member, planId: ids.plan, provider: "sandbox", status: "active", currentPeriodEnd: new Date(Date.now() + DAY) })).rejects.toThrow();
      // Grants (admin, Stage 6) and abandoning a checkout are still allowed.
      await expect(db.update(s.orders).set({ status: "canceled" }).where(eq(s.orders.id, orderId))).resolves.toBeDefined();
    });

    it("a refund revokes the purchase; buying again restores it", async () => {
      const reader = await insertUser(db as never, "refund@pay.invalid");
      as(reader);
      const first = await checkout.startBookCheckout(reader, ids.paid, HOST);
      await checkout.simulateSandboxCheckout(reader, refOf(first.url), "success", HOST);
      expect(await level(ids.paid)).toBe("full");

      const o = await orderRow(first.orderId);
      const refund = signedSandboxEvent({ type: "order.refunded", orderId: o.id, ref: o.providerRef!, amountCents: 999, currency: "USD" });
      expect(await (await webhook(refund.body, refund.signature)).json()).toEqual({ outcome: "processed" });
      expect(await orderRow(first.orderId)).toMatchObject({ status: "refunded" });
      expect((await orderRow(first.orderId)).refundedAt).toBeInstanceOf(Date);
      expect(await level(ids.paid)).toBe("preview");
      expect((await download(ids.paid, "epub")).status).toBe(403);

      const again = await checkout.startBookCheckout(reader, ids.paid, HOST);
      await checkout.simulateSandboxCheckout(reader, refOf(again.url), "success", HOST);
      expect(await level(ids.paid)).toBe("full");
      const [ent] = await db.select().from(s.entitlements).where(and(eq(s.entitlements.userId, reader), eq(s.entitlements.bookId, ids.paid)));
      expect(ent).toMatchObject({ revokedAt: null, orderId: again.orderId });

      // The history lists both orders.
      expect((await checkout.purchaseHistory(reader)).map((h) => h.status).sort()).toEqual(["paid", "refunded"]);
    });
  });

  describe("memberships", () => {
    it("start only after a signed activation, cover only eligible books, and end on schedule", async () => {
      as(ids.member);
      expect(await level(ids.membersOnly)).toBe("preview");
      const { url, subscriptionId } = await checkout.startMembershipCheckout(ids.member, ids.plan, HOST);
      expect(await subRow(subscriptionId)).toMatchObject({ status: "incomplete", priceCents: 799, currency: "USD" });
      expect(await level(ids.membersOnly)).toBe("preview");

      await checkout.simulateSandboxCheckout(ids.member, refOf(url), "success", HOST);
      const sub = await subRow(subscriptionId);
      expect(sub.status).toBe("active");
      expect(sub.currentPeriodEnd!.getTime()).toBeGreaterThan(Date.now() + 27 * DAY);
      expect(await level(ids.membersOnly)).toBe("full");
      expect(await level(ids.paid)).toBe("full");
      // This plan doesn't include downloads.
      expect((await download(ids.membersOnly, "epub")).status).toBe(403);

      await expect(checkout.startMembershipCheckout(ids.member, ids.plan, HOST)).rejects.toThrow(/already have a membership/);

      // Renewal extends; a failed payment keeps access in the grace window.
      await checkout.simulateSandboxMembership(ids.member, subscriptionId, "renew", HOST);
      const renewed = await subRow(subscriptionId);
      expect(renewed.currentPeriodEnd!.getTime()).toBeGreaterThan(sub.currentPeriodEnd!.getTime());
      await checkout.simulateSandboxMembership(ids.member, subscriptionId, "fail", HOST);
      expect((await subRow(subscriptionId)).status).toBe("past_due");
      expect(await level(ids.membersOnly)).toBe("full");

      // Cancelling keeps access to the end of the period.
      await checkout.cancelMembershipAtPeriodEnd(ids.member, subscriptionId, HOST);
      expect(await subRow(subscriptionId)).toMatchObject({ cancelAtPeriodEnd: true });
      expect(await level(ids.membersOnly)).toBe("full");
      await expect(checkout.simulateSandboxMembership(ids.member, subscriptionId, "renew", HOST)).rejects.toThrow(/won’t renew/);

      // Another reader can't cancel or drive it.
      await expect(checkout.cancelMembershipAtPeriodEnd(ids.other, subscriptionId, HOST)).rejects.toThrow(/not found/);
      await expect(checkout.simulateSandboxMembership(ids.other, subscriptionId, "end", HOST)).rejects.toThrow(/not found/);

      // When it ends, membership access stops.
      await checkout.simulateSandboxMembership(ids.member, subscriptionId, "end", HOST);
      expect((await subRow(subscriptionId)).status).toBe("expired");
      expect(await level(ids.membersOnly)).toBe("preview");
      expect(await level(ids.paid)).toBe("preview");
    });

    it("a membership that runs past its period end gives no access, even if still marked active", async () => {
      const reader = await insertUser(db as never, "lapsed@pay.invalid");
      as(reader);
      const { url, subscriptionId } = await checkout.startMembershipCheckout(reader, ids.plan, HOST);
      await checkout.simulateSandboxCheckout(reader, refOf(url), "success", HOST);
      expect(await level(ids.membersOnly)).toBe("full");
      await asPaymentEvent(db, (tx) => tx.update(s.subscriptions).set({ currentPeriodEnd: new Date(Date.now() - 1000) }).where(eq(s.subscriptions.id, subscriptionId)));
      expect(await level(ids.membersOnly)).toBe("preview");
    });

    it("a bought book stays readable after the membership ends", async () => {
      const reader = await insertUser(db as never, "both@pay.invalid");
      as(reader);
      const m = await checkout.startMembershipCheckout(reader, ids.plan, HOST);
      await checkout.simulateSandboxCheckout(reader, refOf(m.url), "success", HOST);
      const b = await checkout.startBookCheckout(reader, ids.paid, HOST);
      await checkout.simulateSandboxCheckout(reader, refOf(b.url), "success", HOST);
      await checkout.simulateSandboxMembership(reader, m.subscriptionId, "end", HOST);
      expect(await level(ids.paid)).toBe("full");
      expect(await level(ids.membersOnly)).toBe("preview");
    });

    it("an abandoned or failed membership checkout grants nothing; manual memberships can't be cancelled by readers", async () => {
      const reader = await insertUser(db as never, "nomember@pay.invalid");
      as(reader);
      const m = await checkout.startMembershipCheckout(reader, ids.plan, HOST);
      await checkout.simulateSandboxCheckout(reader, refOf(m.url), "failure", HOST);
      expect((await subRow(m.subscriptionId)).status).toBe("expired");
      expect(await level(ids.membersOnly)).toBe("preview");
      const activate = signedSandboxEvent({ type: "membership.activated", subscriptionId: m.subscriptionId, ref: refOf(m.url), amountCents: 799, currency: "USD", periodStart: new Date().toISOString(), periodEnd: new Date(Date.now() + 30 * DAY).toISOString() });
      expect(await (await webhook(activate.body, activate.signature)).json()).toMatchObject({ outcome: "rejected" });
      expect(await level(ids.membersOnly)).toBe("preview");

      const [manual] = await db.insert(s.subscriptions).values({ userId: reader, planId: ids.plan, provider: "manual", status: "active", currentPeriodEnd: new Date(Date.now() + DAY) }).returning();
      await expect(checkout.cancelMembershipAtPeriodEnd(reader, manual.id, HOST)).rejects.toThrow(/given to you by the library/);
    });
  });

  describe("free books and downloads", () => {
    it("a free book is readable in full by visitors, with no purchase record", async () => {
      as(null);
      expect(await level(ids.free)).toBe("full");
      as(ids.other);
      expect(await level(ids.free)).toBe("full");
      expect(await db.select().from(s.entitlements).where(eq(s.entitlements.bookId, ids.free))).toHaveLength(0);
      expect(await db.select().from(s.orderItems).where(eq(s.orderItems.bookId, ids.free))).toHaveLength(0);
    });

    it("downloads need sign-in, follow the book's settings, and are recorded", async () => {
      as(null);
      expect((await download(ids.free, "epub")).status).toBe(401);
      as(ids.other);
      const res = await download(ids.free, "epub");
      expect(res.status).toBe(200);
      expect(res.headers.get("content-disposition")).toBe('attachment; filename="free.epub"');
      expect(res.headers.get("cache-control")).toMatch(/no-store/);
      expect(res.headers.get("content-type")).toBe("application/epub+zip");
      expect(new Uint8Array(await res.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
      expect((await download(ids.free, "pdf")).status).toBe(403);
      expect((await download(ids.free, "zip")).status).toBe(400);
      expect((await download(ids.draft, "epub")).status).toBe(404);
      expect((await download(crypto.randomUUID(), "epub")).status).toBe(404);
      // Preview-only readers of a paid book can't download it; the buyer can.
      as(ids.member);
      expect((await download(ids.paid, "epub")).status).toBe(403);
      as(ids.buyer);
      expect((await download(ids.paid, "epub")).status).toBe(200);
      // When downloads are switched off for the book, even owners are refused.
      await db.update(s.books).set({ allowEpubDownload: false }).where(eq(s.books.id, ids.paid));
      expect((await download(ids.paid, "epub")).status).toBe(403);
      await db.update(s.books).set({ allowEpubDownload: true }).where(eq(s.books.id, ids.paid));

      const history = await db.select().from(s.downloads).where(eq(s.downloads.userId, ids.other));
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({ bookId: ids.free, format: "epub" });
    });

    it("members download only when their plan allows it", async () => {
      const reader = await insertUser(db as never, "dl-member@pay.invalid");
      const [plan] = await db.insert(s.subscriptionPlans).values({ slug: "dl", name: "With downloads", priceCents: 999, allowsDownloads: true }).returning();
      const m = await checkout.startMembershipCheckout(reader, plan.id, HOST);
      await checkout.simulateSandboxCheckout(reader, refOf(m.url), "success", HOST);
      as(reader);
      expect((await download(ids.membersOnly, "epub")).status).toBe(200);
    });
  });
});
