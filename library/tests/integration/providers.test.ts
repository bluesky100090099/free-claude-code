/**
 * Paddle and PayPal adapters against the test database. No network: provider APIs are
 * replaced by a fake `fetch` that records requests, Paddle webhooks are signed locally with a
 * throwaway secret, and PayPal's signature check is replaced by a stub (the real one calls
 * PayPal's verify endpoint). No real keys or card data are used anywhere.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { insertUser } from "./users";

const enabled = process.env.INTEGRATION === "1";
const HOST = "books.example.test";
const PADDLE_SECRET = "pdl_ntfset_test_only_not_a_real_secret_0123456789";

type Call = { url: string; method: string; body: unknown; headers: Record<string, string> };

describe.skipIf(!enabled)("Paddle and PayPal (sandbox APIs, mocked)", async () => {
  const { db } = await import("@/server/db/client");
  const s = await import("@/server/db/schema");
  const checkout = await import("@/server/payments/checkout");
  const config = await import("@/server/payments/config");
  const { signPaddle, verifyPaddleSignature, PADDLE_SIGNATURE_HEADER } = await import("@/server/payments/paddle");
  const paypal = await import("@/server/payments/paypal");
  const { receiveWebhook } = await import("@/server/payments/webhook");
  const { fromDecimal, toDecimal } = await import("@/server/payments/provider");

  const ids = {} as Record<"book" | "eurBook" | "madBook" | "plan" | "reader", string>;
  let calls: Call[] = [];
  let responses: { match: RegExp; status?: number; json: unknown }[] = [];

  const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    let body: unknown = init?.body;
    try {
      body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    } catch {
      /* form body */
    }
    calls.push({ url, method: init?.method ?? "GET", body, headers });
    const r = responses.find((x) => x.match.test(url));
    if (!r) return new Response(JSON.stringify({ error: { code: "unexpected" } }), { status: 500 });
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  });

  const order = async (id: string) => (await db.select().from(s.orders).where(eq(s.orders.id, id)))[0];
  const sub = async (id: string) => (await db.select().from(s.subscriptions).where(eq(s.subscriptions.id, id)))[0];
  const owns = async (bookId: string) =>
    (await db.select().from(s.entitlements).where(eq(s.entitlements.userId, ids.reader))).some((e) => e.bookId === bookId && !e.revokedAt);

  function paddleHook(event: Record<string, unknown>, opts: { secret?: string; ts?: number; header?: string | null } = {}) {
    const body = JSON.stringify({ event_id: `evt_${crypto.randomUUID().replace(/-/g, "")}`, occurred_at: new Date().toISOString(), ...event });
    const sig = opts.header === undefined ? signPaddle(opts.secret ?? PADDLE_SECRET, body, opts.ts) : opts.header;
    return { body, send: () => receiveWebhook("paddle", new Request(`https://${HOST}/api/payments/webhook/paddle`, { method: "POST", headers: { host: HOST, "content-type": "application/json", ...(sig ? { [PADDLE_SIGNATURE_HEADER]: sig } : {}) }, body })) };
  }
  const sendRaw = (provider: string, body: string, headers: Record<string, string>) =>
    receiveWebhook(provider, new Request(`https://${HOST}/api/payments/webhook/${provider}`, { method: "POST", headers: { host: HOST, ...headers }, body }));

  beforeAll(async () => {
    await db.execute(sql`truncate table users, publishers, books, subscription_plans, orders, payment_events, rate_limits restart identity cascade`);
    const [pub] = await db.insert(s.publishers).values({ name: "Provider Press", slug: "provider-press" }).returning();
    const base = { publisherId: pub.id, description: "d", status: "published" as const, previewMode: "percent" as const, previewPercent: 20 };
    const rows = await db
      .insert(s.books)
      .values([
        { ...base, slug: "usd", title: "Dollar Book", priceCents: 1250, currency: "USD" },
        { ...base, slug: "eur", title: "Euro Book", priceCents: 900, currency: "EUR" },
        { ...base, slug: "mad", title: "Dirham Book", priceCents: 9900, currency: "MAD" },
      ])
      .returning();
    [ids.book, ids.eurBook, ids.madBook] = rows.map((r) => r.id);
    const [plan] = await db.insert(s.subscriptionPlans).values({ slug: "monthly-p", name: "Monthly", priceCents: 500, currency: "USD", allowsDownloads: false }).returning();
    ids.plan = plan.id;
    ids.reader = await insertUser(db as never, "reader@providers.invalid");
  });

  beforeEach(async () => {
    await db.execute(sql`truncate table rate_limits`);
    calls = [];
    responses = [];
    vi.stubGlobal("fetch", fakeFetch);
    vi.stubEnv("PAYMENTS_PROVIDERS", "paddle,paypal");
    vi.stubEnv("PAYMENTS_PROVIDER", "");
    vi.stubEnv("PAYMENTS_MODE", "test");
    vi.stubEnv("PAYMENTS_LIVE_APPROVED", "");
    vi.stubEnv("PADDLE_API_KEY", "test_dummy_key");
    vi.stubEnv("PADDLE_WEBHOOK_SECRET", PADDLE_SECRET);
    vi.stubEnv("PADDLE_CLIENT_TOKEN", "test_dummy_token");
    vi.stubEnv("PAYPAL_CLIENT_ID", "dummy-client");
    vi.stubEnv("PAYPAL_CLIENT_SECRET", "dummy-secret");
    vi.stubEnv("PAYPAL_WEBHOOK_ID", "WH-DUMMY");
    paypal.resetPayPalTokenCache();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("configuration", () => {
    it("enables each provider separately and never goes live without explicit approval", () => {
      const env = { PAYMENTS_PROVIDERS: "paddle, PayPal", PADDLE_API_KEY: "k", PADDLE_WEBHOOK_SECRET: "s", PADDLE_CLIENT_TOKEN: "t" };
      expect(config.configuredProviders(env)).toEqual(["paddle", "paypal"]);
      expect(config.activeProviders(HOST, env)).toEqual(["paddle"]); // PayPal keys missing
      expect(config.realProviderStatus("paypal", env)).toEqual({ enabled: false, reason: "missing PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_WEBHOOK_ID" });
      expect(config.activeProviders(HOST, { ...env, PAYMENTS_MODE: "live" })).toEqual([]);
      expect(config.paymentConfigProblems({ ...env, PAYMENTS_MODE: "live" })).toContain("PAYMENTS_MODE=live requires PAYMENTS_LIVE_APPROVED=true (the owner's explicit approval).");
      expect(config.activeProviders(HOST, { ...env, PAYMENTS_MODE: "live", PAYMENTS_LIVE_APPROVED: "true" })).toEqual(["paddle"]);
      expect(config.paymentConfigProblems({ PAYMENTS_PROVIDERS: "sandbox,paddle", PAYMENTS_MODE: "live", PAYMENTS_LIVE_APPROVED: "true" })).toEqual(
        expect.arrayContaining([expect.stringMatching(/sandbox/), expect.stringMatching(/PADDLE_API_KEY/)]),
      );
      expect(config.paymentConfigProblems({ PAYMENTS_PROVIDERS: "stripe" })).toEqual(["stripe is not a supported payment provider."]);
      expect(config.paymentConfigProblems({ PAYMENTS_MODE: "production" })[0]).toMatch(/must be "test" or "live"/);
      // Old single-provider variable still works.
      expect(config.configuredProviders({ PAYMENTS_PROVIDER: "sandbox" })).toEqual(["sandbox"]);
      expect(config.sandboxStatus("localhost", { PAYMENTS_PROVIDERS: "sandbox", SANDBOX_WEBHOOK_SECRET: "x".repeat(32), APP_URL: "http://localhost:3000", BETTER_AUTH_URL: "http://localhost:3000", PAYMENTS_MODE: "live" }).enabled).toBe(false);
    });

    it("converts amounts without floating-point surprises", () => {
      expect(toDecimal(1250, "USD")).toBe("12.50");
      expect(toDecimal(500, "JPY")).toBe("500");
      expect(fromDecimal("12.50", "USD")).toBe(1250);
      expect(fromDecimal("0.29", "USD")).toBe(29);
      expect(fromDecimal("12.5", "EUR")).toBe(1250);
      expect(fromDecimal("12.505", "USD")).toBeNull();
      expect(fromDecimal("-1.00", "USD")).toBeNull();
      expect(fromDecimal("500.5", "JPY")).toBeNull();
    });
  });

  describe("Paddle", () => {
    it("verifies Paddle-Signature (ts:rawBody, HMAC-SHA256) and rejects stale, tampered or missing signatures", () => {
      const body = '{"a":1}';
      const now = Math.floor(Date.now() / 1000);
      expect(verifyPaddleSignature(PADDLE_SECRET, signPaddle(PADDLE_SECRET, body, now), body, now)).toEqual({ ok: true });
      expect(verifyPaddleSignature(PADDLE_SECRET, signPaddle(PADDLE_SECRET, body, now), '{"a":2}', now)).toEqual({ ok: false, reason: "mismatch" });
      expect(verifyPaddleSignature(PADDLE_SECRET, signPaddle("another-secret", body, now), body, now)).toEqual({ ok: false, reason: "mismatch" });
      expect(verifyPaddleSignature(PADDLE_SECRET, signPaddle(PADDLE_SECRET, body, now - 600), body, now)).toEqual({ ok: false, reason: "expired" });
      expect(verifyPaddleSignature(PADDLE_SECRET, null, body, now)).toEqual({ ok: false, reason: "missing" });
      expect(verifyPaddleSignature(PADDLE_SECRET, "garbage", body, now)).toEqual({ ok: false, reason: "malformed" });
      // During secret rotation Paddle may send several h1 values; any valid one is enough.
      const good = signPaddle(PADDLE_SECRET, body, now).split(";")[1];
      expect(verifyPaddleSignature(PADDLE_SECRET, `ts=${now};h1=${"0".repeat(64)};${good}`, body, now)).toEqual({ ok: true });
    });

    it("book purchase: creates a sandbox transaction, and only a signed, matching webhook unlocks the book", async () => {
      responses.push({ match: /sandbox-api\.paddle\.com\/transactions$/, json: { data: { id: "txn_01testbook000000000000001" } } });
      const start = await checkout.startBookCheckout(ids.reader, ids.book, HOST, new Date(), "paddle");
      expect(start.url).toBe("/checkout/paddle?_ptxn=txn_01testbook000000000000001");
      const req = calls[0];
      expect(req.url).toBe("https://sandbox-api.paddle.com/transactions");
      expect(req.headers.authorization).toBe("Bearer test_dummy_key");
      const b = req.body as { items: { price: { unit_price: { amount: string; currency_code: string } } }[]; custom_data: { order_id: string } };
      expect(b.items[0].price.unit_price).toEqual({ amount: "1250", currency_code: "USD" });
      expect(b.custom_data.order_id).toBe(start.orderId);
      expect((await order(start.orderId)).providerRef).toBe("txn_01testbook000000000000001");

      const txn = (amount: string, extra: Record<string, unknown> = {}) => ({
        event_type: "transaction.completed",
        data: { id: "txn_01testbook000000000000001", status: "completed", currency_code: "USD", custom_data: { order_id: start.orderId }, items: [{ quantity: 1, price: { unit_price: { amount, currency_code: "USD" } } }], ...extra },
      });
      // Unsigned / wrongly signed: refused, nothing recorded.
      expect((await paddleHook(txn("1250"), { header: null }).send()).status).toBe(400);
      expect((await paddleHook(txn("1250"), { secret: "wrong-secret" }).send()).status).toBe(400);
      // Signed but for a different amount: recorded as rejected, nothing unlocked.
      const cheap = await (await paddleHook(txn("1")).send()).json();
      expect(cheap).toEqual({ outcome: "rejected", reason: "amount_mismatch" });
      // Signed for another transaction id: rejected.
      const other = await (await paddleHook(txn("1250", { id: "txn_someoneelse0000000000000" })).send()).json();
      expect(other.reason).toBe("order_reference_mismatch");
      expect(await owns(ids.book)).toBe(false);

      const hook = paddleHook(txn("1250"));
      expect(await (await hook.send()).json()).toEqual({ outcome: "processed" });
      expect((await order(start.orderId)).status).toBe("paid");
      expect(await owns(ids.book)).toBe(true);
      // The same event again (Paddle retries): nothing changes.
      expect(await (await sendRaw("paddle", hook.body, { [PADDLE_SIGNATURE_HEADER]: signPaddle(PADDLE_SECRET, hook.body) })).json()).toEqual({ outcome: "duplicate" });

      // Genuine but irrelevant notifications are acknowledged and ignored.
      expect(await (await paddleHook({ event_type: "customer.created", data: { id: "ctm_1" } }).send()).json()).toEqual({ outcome: "ignored", reason: "unhandled_customer.created" });

      // Refund: the admin's request changes nothing until Paddle's approved adjustment arrives.
      responses.push({ match: /\/adjustments$/, json: { data: { id: "adj_1", status: "pending_approval" } } });
      const paddle = (await import("@/server/payments/registry")).enabledProvider("paddle", HOST)!;
      const o = await order(start.orderId);
      expect(await paddle.requestRefund({ id: o.id, providerRef: o.providerRef!, totalCents: o.totalCents, currency: o.currency })).toEqual({ outcome: "requested" });
      expect(calls.at(-1)!.body).toMatchObject({ action: "refund", type: "full", transaction_id: "txn_01testbook000000000000001" });
      expect((await order(start.orderId)).status).toBe("paid");
      const adj = (status: string, type = "full") => ({ event_type: "adjustment.updated", data: { id: "adj_1", action: "refund", type, status, transaction_id: "txn_01testbook000000000000001", currency_code: "USD" } });
      expect((await (await paddleHook(adj("pending_approval")).send()).json()).outcome).toBe("ignored");
      expect((await (await paddleHook(adj("approved", "partial")).send()).json()).outcome).toBe("ignored");
      expect(await owns(ids.book)).toBe(true);
      expect(await (await paddleHook(adj("approved")).send()).json()).toEqual({ outcome: "processed" });
      expect((await order(start.orderId)).status).toBe("refunded");
      expect(await owns(ids.book)).toBe(false);
    });

    it("membership: activation, renewal, failed payment, cancel at period end and end, all by signed events", async () => {
      responses.push({ match: /\/transactions$/, json: { data: { id: "txn_01membership00000000000001" } } });
      const start = await checkout.startMembershipCheckout(ids.reader, ids.plan, HOST, new Date(), "paddle");
      const body = calls[0].body as { items: { price: { billing_cycle: unknown } }[]; custom_data: unknown };
      expect(body.items[0].price.billing_cycle).toEqual({ interval: "month", frequency: 1 });
      expect(body.custom_data).toEqual({ subscription_id: start.subscriptionId });

      const t0 = new Date();
      const t1 = new Date(t0.getTime() + 30 * 86_400_000);
      const t2 = new Date(t1.getTime() + 30 * 86_400_000);
      const completed = (id: string, origin: string, from: Date, to: Date, custom: Record<string, unknown> | null) => ({
        event_type: "transaction.completed",
        data: { id, status: "completed", origin, subscription_id: "sub_01paddle0000000000000001", currency_code: "USD", custom_data: custom, items: [{ quantity: 1, price: { unit_price: { amount: "500", currency_code: "USD" } } }], billing_period: { starts_at: from.toISOString(), ends_at: to.toISOString() } },
      });
      expect(await (await paddleHook(completed("txn_01membership00000000000001", "web", t0, t1, { subscription_id: start.subscriptionId })).send()).json()).toEqual({ outcome: "processed" });
      let m = await sub(start.subscriptionId);
      expect(m.status).toBe("active");
      expect(m.providerSubscriptionRef).toBe("sub_01paddle0000000000000001");
      expect(m.currentPeriodEnd!.toISOString()).toBe(t1.toISOString());

      // Renewal transaction (no custom data): matched through Paddle's subscription id.
      expect(await (await paddleHook(completed("txn_01renewal000000000000001", "subscription_recurring", t1, t2, null)).send()).json()).toEqual({ outcome: "processed" });
      expect((await sub(start.subscriptionId)).currentPeriodEnd!.toISOString()).toBe(t2.toISOString());

      expect((await (await paddleHook({ event_type: "subscription.past_due", data: { id: "sub_01paddle0000000000000001", status: "past_due" } }).send()).json()).outcome).toBe("processed");
      expect((await sub(start.subscriptionId)).status).toBe("past_due");

      // The reader cancels: we ask Paddle; the change is applied when Paddle confirms.
      responses.push({ match: /\/subscriptions\/sub_01paddle0000000000000001\/cancel$/, json: { data: { id: "sub_01paddle0000000000000001" } } });
      await checkout.cancelMembershipAtPeriodEnd(ids.reader, start.subscriptionId, HOST);
      expect(calls.at(-1)).toMatchObject({ method: "POST", body: { effective_from: "next_billing_period" } });
      expect((await sub(start.subscriptionId)).cancelAtPeriodEnd).toBe(false);
      await paddleHook({ event_type: "subscription.updated", data: { id: "sub_01paddle0000000000000001", status: "active", scheduled_change: { action: "cancel", effective_at: t2.toISOString() } } }).send();
      expect((await sub(start.subscriptionId)).cancelAtPeriodEnd).toBe(true);

      await paddleHook({ event_type: "subscription.canceled", data: { id: "sub_01paddle0000000000000001", status: "canceled", canceled_at: t2.toISOString() } }).send();
      m = await sub(start.subscriptionId);
      expect(m.status).toBe("expired");

      // A forged event naming somebody else's Paddle subscription is ignored.
      expect((await (await paddleHook({ event_type: "subscription.canceled", data: { id: "sub_unknown", canceled_at: t2.toISOString() } }).send()).json()).outcome).toBe("ignored");
    });

    it("API failures don't create orders, and nothing secret is logged", async () => {
      responses.push({ match: /\/transactions$/, status: 401, json: { error: { code: "authentication_malformed" } } });
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      await expect(checkout.startBookCheckout(ids.reader, ids.eurBook, HOST, new Date(), "paddle")).rejects.toThrow(/refused/);
      const logged = errors.mock.calls.flat().join(" ");
      expect(logged).toContain("authentication_malformed");
      expect(logged).not.toContain("test_dummy_key");
      errors.mockRestore();
      expect((await db.select().from(s.orders).where(eq(s.orders.userId, ids.reader))).some((o) => o.totalCents === 900)).toBe(false);
      expect(await db.select().from(s.orderItems).where(eq(s.orderItems.bookId, ids.eurBook))).toHaveLength(0);
    });
  });

  describe("PayPal", () => {
    const capture = (type: string, orderId: string, paypalOrderId: string, value: string, currency = "EUR") => ({
      id: `WH-${crypto.randomUUID()}`,
      event_type: type,
      create_time: new Date().toISOString(),
      resource: { id: "CAP-1", custom_id: orderId, amount: { currency_code: currency, value }, supplementary_data: { related_ids: { order_id: paypalOrderId } } },
    });

    it("one-time purchase: approve link, capture on return, unlock only on the verified webhook", async () => {
      responses.push({ match: /\/v1\/oauth2\/token$/, json: { access_token: "A21-dummy", expires_in: 3600 } });
      responses.push({ match: /\/v2\/checkout\/orders$/, json: { id: "5O190127TN364715T", links: [{ rel: "payer-action", href: "https://www.sandbox.paypal.com/checkoutnow?token=5O190127TN364715T" }] } });
      const start = await checkout.startBookCheckout(ids.reader, ids.eurBook, HOST, new Date(), "paypal");
      expect(start.url).toBe("https://www.sandbox.paypal.com/checkoutnow?token=5O190127TN364715T");
      const create = calls.find((c) => c.url.endsWith("/v2/checkout/orders"))!;
      expect(create.url.startsWith("https://api-m.sandbox.paypal.com")).toBe(true);
      expect(create.headers["paypal-request-id"]).toBe(`order-${start.orderId}`);
      expect(create.body).toMatchObject({ intent: "CAPTURE", purchase_units: [{ custom_id: start.orderId, amount: { currency_code: "EUR", value: "9.00" } }] });

      const ok = async (event: unknown, genuine = true) => {
        const body = JSON.stringify(event);
        return paypal.verifyPayPalWebhook(new Request(`https://${HOST}/x`, { method: "POST", body }), async () => genuine);
      };
      expect(await ok(capture("PAYMENT.CAPTURE.COMPLETED", start.orderId, "5O190127TN364715T", "9.00"), false)).toEqual({ ok: false, status: 400, reason: "signature_mismatch" });
      const { applyPaymentEvent } = await import("@/server/payments/process");
      const wrongAmount = await ok(capture("PAYMENT.CAPTURE.COMPLETED", start.orderId, "5O190127TN364715T", "0.01"));
      expect(wrongAmount.ok && "envelope" in wrongAmount && (await applyPaymentEvent("paypal", wrongAmount.envelope))).toEqual({ outcome: "rejected", reason: "amount_mismatch" });
      const wrongOrder = await ok(capture("PAYMENT.CAPTURE.COMPLETED", start.orderId, "OTHERPAYPALORDER", "9.00"));
      expect(wrongOrder.ok && "envelope" in wrongOrder && (await applyPaymentEvent("paypal", wrongOrder.envelope))).toMatchObject({ reason: "order_reference_mismatch" });
      expect(await owns(ids.eurBook)).toBe(false);

      const good = await ok(capture("PAYMENT.CAPTURE.COMPLETED", start.orderId, "5O190127TN364715T", "9.00"));
      expect(good.ok && "envelope" in good && (await applyPaymentEvent("paypal", good.envelope))).toEqual({ outcome: "processed" });
      expect(await owns(ids.eurBook)).toBe(true);

      // A partial refund keeps access; a full refund removes it.
      const partial = await ok(capture("PAYMENT.CAPTURE.REFUNDED", start.orderId, "", "4.00"));
      expect(partial.ok && "envelope" in partial && (await applyPaymentEvent("paypal", partial.envelope))).toMatchObject({ outcome: "rejected", reason: "amount_mismatch" });
      expect(await owns(ids.eurBook)).toBe(true);
      const full = await ok(capture("PAYMENT.CAPTURE.REFUNDED", start.orderId, "", "9.00"));
      expect(full.ok && "envelope" in full && (await applyPaymentEvent("paypal", full.envelope))).toEqual({ outcome: "processed" });
      expect(await owns(ids.eurBook)).toBe(false);

      // Events for orders that aren't PayPal orders of ours are ignored.
      expect(await ok(capture("PAYMENT.CAPTURE.COMPLETED", crypto.randomUUID(), "X", "1.00"))).toEqual({ ok: true, ignore: "unknown_order" });
    });

    it("the real verifier asks PayPal's verify endpoint with our webhook id, and the webhook route refuses unverified events", async () => {
      responses.push({ match: /\/v1\/oauth2\/token$/, json: { access_token: "A21-dummy", expires_in: 3600 } });
      responses.push({ match: /verify-webhook-signature$/, json: { verification_status: "FAILURE" } });
      const body = JSON.stringify(capture("PAYMENT.CAPTURE.COMPLETED", crypto.randomUUID(), "X", "1.00"));
      const res = await sendRaw("paypal", body, { "paypal-transmission-id": "t1", "paypal-transmission-sig": "sig", "paypal-transmission-time": new Date().toISOString(), "paypal-cert-url": "https://api.sandbox.paypal.com/cert", "paypal-auth-algo": "SHA256withRSA" });
      expect(res.status).toBe(400);
      const verifyCall = calls.find((c) => c.url.endsWith("/v1/notifications/verify-webhook-signature"))!;
      expect(verifyCall.body).toMatchObject({ webhook_id: "WH-DUMMY", transmission_id: "t1", transmission_sig: "sig" });
      // Missing PayPal headers: refused without calling PayPal.
      calls = [];
      expect((await sendRaw("paypal", body, {})).status).toBe(400);
      expect(calls.filter((c) => c.url.includes("verify-webhook-signature"))).toHaveLength(0);
    });

    it("the return route captures only the reader's own matching PayPal order", async () => {
      const route = await import("@/app/api/payments/paypal/return/route");
      const viewerMod = await import("@/server/auth/viewer");
      const spy = vi.spyOn(viewerMod, "getCurrentUser").mockResolvedValue({ id: ids.reader } as never);
      responses.push({ match: /\/v1\/oauth2\/token$/, json: { access_token: "A21-dummy", expires_in: 3600 } });
      responses.push({ match: /\/v2\/checkout\/orders$/, json: { id: "RETURNORDER1", links: [{ rel: "approve", href: "https://www.sandbox.paypal.com/checkoutnow?token=RETURNORDER1" }] } });
      responses.push({ match: /\/capture$/, json: { id: "RETURNORDER1", status: "COMPLETED" } });
      await db.execute(sql`truncate table rate_limits`);
      const book = (await db.insert(s.books).values({ publisherId: (await db.select().from(s.publishers))[0].id, slug: "ret", title: "Return Book", description: "d", priceCents: 300, currency: "USD", status: "published" }).returning())[0];
      const start = await checkout.startBookCheckout(ids.reader, book.id, HOST, new Date(), "paypal");
      const hit = (token: string) => route.GET(new Request(`https://${HOST}/api/payments/paypal/return?order=${start.orderId}&token=${token}`, { headers: { host: HOST } }));
      await hit("SOMEONEELSE");
      expect(calls.some((c) => c.url.endsWith("/capture"))).toBe(false);
      const res = await hit("RETURNORDER1");
      expect(res.status).toBe(303);
      expect(calls.filter((c) => c.url.endsWith("/v2/checkout/orders/RETURNORDER1/capture"))).toHaveLength(1);
      // Capturing is not proof of payment: the order is still pending until the webhook.
      expect((await order(start.orderId)).status).toBe("pending");
      spy.mockRestore();
    });

    it("PayPal can't take memberships or currencies it doesn't list (e.g. MAD)", async () => {
      await expect(checkout.startMembershipCheckout(ids.reader, ids.plan, HOST, new Date(), "paypal")).rejects.toThrow(/PayPal directly/);
      await expect(checkout.startBookCheckout(ids.reader, ids.madBook, HOST, new Date(), "paypal")).rejects.toThrow(/doesn’t accept MAD/);
      await expect(checkout.startBookCheckout(ids.reader, ids.madBook, HOST, new Date(), "stripe")).rejects.toThrow(/isn’t available/);
      expect(calls).toHaveLength(0);
    });
  });
});
