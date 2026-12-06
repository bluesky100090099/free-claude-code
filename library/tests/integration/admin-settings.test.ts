/**
 * Store settings (default currency, nothing assumed) and the archive/unpublish impact
 * shown to admins.
 */
import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { insertUser } from "./users";

type V = { id: string; email: string; name: string; role: "reader" | "admin"; emailVerified: boolean; hemisphere: null; sessionId: string; twoFactorEnabled: boolean; secondFactor: boolean };
const state = vi.hoisted(() => ({ viewer: null as V | null }));
vi.mock("@/server/auth/viewer", () => ({
  getCurrentUser: async () => state.viewer,
  getCurrentUserId: async () => state.viewer?.id ?? null,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const enabled = process.env.INTEGRATION === "1";
const DAY = 86_400_000;

describe.skipIf(!enabled)("store settings and status impact", async () => {
  const { db } = await import("@/server/db/client");
  const s = await import("@/server/db/schema");
  const actions = await import("@/app/admin/actions");
  const settings = await import("@/server/settings/store");
  const adminBooks = await import("@/server/admin/books");
  const people = {} as Record<"admin" | "reader", V>;
  const form = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };

  beforeAll(async () => {
    await db.execute(sql`truncate table users, publishers, books, subscription_plans, orders, payment_events, admin_audit_log, site_settings, rate_limits restart identity cascade`);
    await db.insert(s.publishers).values({ name: "Set Press", slug: "set-press" });
    for (const [k, role] of [["admin", "admin"], ["reader", "reader"]] as const) {
      const id = await insertUser(db as never, `${k}@set.invalid`, role);
      people[k] = { id, email: `${k}@set.invalid`, name: k, role, emailVerified: true, hemisphere: null, sessionId: crypto.randomUUID(), twoFactorEnabled: true, secondFactor: true };
    }
  });
  beforeEach(() => (state.viewer = null));

  it("has no default currency until the owner chooses one; only admins can set it, and it is logged", async () => {
    expect(await settings.getStoreSettings()).toEqual({ defaultCurrency: null });
    state.viewer = people.reader;
    expect(await actions.saveStoreSettingsAction(null, form({ defaultCurrency: "EUR" }))).toMatchObject({ ok: false, message: "You don’t have permission to do that." });
    state.viewer = people.admin;
    expect(await actions.saveStoreSettingsAction(null, form({ defaultCurrency: "euro" }))).toMatchObject({ ok: false, fields: { defaultCurrency: expect.any(String) } });
    expect(await actions.saveStoreSettingsAction(null, form({ defaultCurrency: "mad" }))).toMatchObject({ ok: true });
    expect(await settings.getStoreSettings()).toEqual({ defaultCurrency: "MAD" });
    const [log] = await db.select().from(s.adminAuditLog).where(eq(s.adminAuditLog.action, "settings.store_updated"));
    expect(log.details).toEqual({ before: null, after: "MAD" });

    // New drafts start in the chosen currency.
    expect(await actions.createBookAction(null, form({ title: "Currency Test" })).catch((e) => e)).toBeDefined();
    const [book] = await db.select().from(s.books).where(eq(s.books.title, "Currency Test"));
    expect(book.currency).toBe("MAD");
  });

  it("reports who an archive affects: owners keep it, members lose it", async () => {
    const [pub] = await db.select().from(s.publishers);
    const [book] = await db
      .insert(s.books)
      .values({ publisherId: pub.id, slug: "impact", title: "Impact", description: "d", currency: "MAD", priceCents: 5000, status: "published", subscriptionEligible: true })
      .returning();
    const [plan] = await db.insert(s.subscriptionPlans).values({ slug: "p", name: "P", priceCents: 3000, currency: "MAD" }).returning();
    const owner = await insertUser(db as never, "owner@set.invalid");
    const member = await insertUser(db as never, "member@set.invalid");
    const lapsed = await insertUser(db as never, "lapsed@set.invalid");
    await db.insert(s.entitlements).values({ userId: owner, bookId: book.id, source: "grant" });
    await db.insert(s.subscriptions).values([
      { userId: member, planId: plan.id, provider: "manual", status: "active", currentPeriodEnd: new Date(Date.now() + 10 * DAY) },
      { userId: lapsed, planId: plan.id, provider: "manual", status: "active", currentPeriodEnd: new Date(Date.now() - 10 * DAY) },
    ]);
    expect(await adminBooks.bookStatusImpact(book.id)).toEqual({ owners: 1, members: 1, pendingCheckouts: 0 });

    // Unpublishing is refused while someone owns it; archiving is allowed.
    state.viewer = people.admin;
    expect(await actions.changeBookStatusAction(null, form({ bookId: book.id, status: "draft" }))).toMatchObject({ ok: false, message: expect.stringMatching(/Archive it instead/) });
    expect(await actions.changeBookStatusAction(null, form({ bookId: book.id, status: "archived" }))).toMatchObject({ ok: true });
  });
});
