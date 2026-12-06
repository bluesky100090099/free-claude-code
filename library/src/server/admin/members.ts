import "server-only";
import { and, asc, desc, eq, gt, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db/client";
import {
  adminAuditLog,
  authSessions,
  books,
  entitlements,
  savedBooks,
  subscriptionPlanBooks,
  subscriptionPlans,
  subscriptions,
  users,
} from "@/server/db/schema";
import { audit } from "./audit";
import { AdminInputError, parsePrice, parseWith, SLUG_RE, slugify, toStoredAmount } from "./errors";
import type { Admin } from "./guard";

type Ctx = { ip?: string | null };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 25;

/*
 * Users and access records. Nothing here changes a user's role: administrators are
 * provisioned only with the command-line tool (npm run admin).
 * Nothing here takes or records a payment either; access granted here is a manual grant.
 */

// ─── Users ─────────────────────────────────────────────────────────────────────────────────

export async function listUsers(opts: { q?: string; page?: number } = {}) {
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const q = opts.q?.trim().slice(0, 100);
  const where = q ? or(ilike(users.email, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`), ilike(users.name, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)) : undefined;
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        emailVerified: users.emailVerified,
        createdAt: users.createdAt,
        books: sql<number>`(select count(*)::int from ${entitlements} where ${entitlements.userId} = ${users.id} and ${entitlements.revokedAt} is null)`,
        member: sql<boolean>`exists (select 1 from ${subscriptions} where ${subscriptions.userId} = ${users.id} and ${subscriptions.status} in ('active', 'trialing'))`,
      })
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(PAGE)
      .offset((page - 1) * PAGE),
    db.select({ total: sql<number>`count(*)::int` }).from(users).where(where),
  ]);
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE)) };
}

export async function userDetail(userId: string) {
  if (!UUID.test(userId)) return null;
  const [user] = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role, emailVerified: users.emailVerified, hemisphere: users.hemisphere, createdAt: users.createdAt, updatedAt: users.updatedAt })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) return null;
  const [sessions, ents, subs, [saved]] = await Promise.all([
    db
      .select({ id: authSessions.id, createdAt: authSessions.createdAt, updatedAt: authSessions.updatedAt, userAgent: authSessions.userAgent })
      .from(authSessions)
      .where(and(eq(authSessions.userId, userId), gt(authSessions.expiresAt, new Date())))
      .orderBy(desc(authSessions.updatedAt))
      .limit(20),
    db
      .select({ id: entitlements.id, bookId: entitlements.bookId, title: books.title, slug: books.slug, source: entitlements.source, createdAt: entitlements.createdAt, revokedAt: entitlements.revokedAt })
      .from(entitlements)
      .innerJoin(books, eq(books.id, entitlements.bookId))
      .where(eq(entitlements.userId, userId))
      .orderBy(desc(entitlements.createdAt)),
    db
      .select({ id: subscriptions.id, plan: subscriptionPlans.name, planId: subscriptionPlans.id, status: subscriptions.status, provider: subscriptions.provider, currentPeriodStart: subscriptions.currentPeriodStart, currentPeriodEnd: subscriptions.currentPeriodEnd, createdAt: subscriptions.createdAt })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
      .where(eq(subscriptions.userId, userId))
      .orderBy(desc(subscriptions.createdAt)),
    db.select({ n: sql<number>`count(*)::int` }).from(savedBooks).where(eq(savedBooks.userId, userId)),
  ]);
  return { user, sessions, entitlements: ents, subscriptions: subs, savedCount: saved.n, now: new Date() };
}

async function loadUser(userId: string) {
  if (!UUID.test(userId)) throw new AdminInputError("That account doesn’t exist.");
  const [u] = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, userId));
  if (!u) throw new AdminInputError("That account doesn’t exist.");
  return u;
}

// ─── Book access (entitlements) ────────────────────────────────────────────────────────────

/** Give a reader permanent access to a book without a purchase. Restores a revoked grant. */
export async function grantBook(admin: Admin, userId: string, bookId: string, ctx: Ctx = {}) {
  const user = await loadUser(userId);
  if (!UUID.test(bookId)) throw new AdminInputError("Choose a book.");
  const [book] = await db.select({ id: books.id, title: books.title, status: books.status }).from(books).where(eq(books.id, bookId));
  if (!book) throw new AdminInputError("That book doesn’t exist.");
  if (book.status === "draft") throw new AdminInputError("Drafts can’t be granted. Publish the book first.");
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: entitlements.id, revokedAt: entitlements.revokedAt })
      .from(entitlements)
      .where(and(eq(entitlements.userId, userId), eq(entitlements.bookId, bookId), eq(entitlements.source, "grant")))
      .for("update");
    if (existing && !existing.revokedAt) throw new AdminInputError(`${user.email} already has a grant for “${book.title}”.`);
    let id: string;
    if (existing) {
      await tx.update(entitlements).set({ revokedAt: null }).where(eq(entitlements.id, existing.id));
      id = existing.id;
    } else {
      [{ id }] = await tx.insert(entitlements).values({ userId, bookId, source: "grant" }).returning({ id: entitlements.id });
    }
    await audit(admin, { action: "entitlement.granted", targetType: "entitlement", targetId: id, summary: `Granted “${book.title}” to ${user.email}`, details: { userId, bookId } }, { tx, ip: ctx.ip });
  });
}

/** Revoke (or restore) one access record. Records are never deleted, so history is kept. */
export async function setEntitlementRevoked(admin: Admin, entitlementId: string, revoked: boolean, ctx: Ctx = {}) {
  if (!UUID.test(entitlementId)) throw new AdminInputError("That access record doesn’t exist.");
  const [row] = await db
    .select({ id: entitlements.id, revokedAt: entitlements.revokedAt, source: entitlements.source, userId: entitlements.userId, email: users.email, title: books.title, bookId: books.id })
    .from(entitlements)
    .innerJoin(users, eq(users.id, entitlements.userId))
    .innerJoin(books, eq(books.id, entitlements.bookId))
    .where(eq(entitlements.id, entitlementId));
  if (!row) throw new AdminInputError("That access record doesn’t exist.");
  if (Boolean(row.revokedAt) === revoked) return;
  await db.transaction(async (tx) => {
    await tx.update(entitlements).set({ revokedAt: revoked ? new Date() : null }).where(eq(entitlements.id, entitlementId));
    await audit(
      admin,
      { action: revoked ? "entitlement.revoked" : "entitlement.restored", targetType: "entitlement", targetId: entitlementId, summary: `${revoked ? "Revoked" : "Restored"} ${row.email}’s ${row.source} of “${row.title}”`, details: { userId: row.userId, bookId: row.bookId, source: row.source } },
      { tx, ip: ctx.ip },
    );
  });
}

// ─── Manual memberships ────────────────────────────────────────────────────────────────────

const dateOnly = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-31.")
  .refine((v) => !Number.isNaN(Date.parse(v)), "Use a real date.");

export const manualMembershipSchema = z.object({
  planId: z.string().regex(UUID, "Choose a plan."),
  periodEnd: dateOnly,
});

/**
 * Record a membership given outside the payment system (a gift, a review copy, a test).
 * Provider "manual": no payment provider is contacted and none will renew it.
 */
export async function addManualMembership(admin: Admin, userId: string, input: z.input<typeof manualMembershipSchema>, ctx: Ctx = {}) {
  const user = await loadUser(userId);
  const v = parseWith(manualMembershipSchema, input);
  const end = new Date(`${v.periodEnd}T23:59:59Z`);
  if (end.getTime() <= Date.now()) throw new AdminInputError("Please correct the highlighted fields.", { periodEnd: "The end date must be in the future." });
  if (end.getTime() > Date.now() + 5 * 366 * 86_400_000) throw new AdminInputError("Please correct the highlighted fields.", { periodEnd: "Choose an end date within five years." });
  const [plan] = await db.select({ id: subscriptionPlans.id, name: subscriptionPlans.name }).from(subscriptionPlans).where(eq(subscriptionPlans.id, v.planId));
  if (!plan) throw new AdminInputError("That plan doesn’t exist.");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(subscriptions)
      .values({ userId, planId: plan.id, status: "active", provider: "manual", providerRef: null, currentPeriodStart: new Date(), currentPeriodEnd: end, cancelAtPeriodEnd: true })
      .returning({ id: subscriptions.id });
    await audit(admin, { action: "subscription.manual_added", targetType: "subscription", targetId: row.id, summary: `Gave ${user.email} a ${plan.name} membership until ${v.periodEnd}`, details: { userId, planId: plan.id, periodEnd: v.periodEnd } }, { tx, ip: ctx.ip });
  });
}

/** End a manual membership now. Provider-managed memberships are changed at the provider. */
export async function endManualMembership(admin: Admin, subscriptionId: string, ctx: Ctx = {}) {
  if (!UUID.test(subscriptionId)) throw new AdminInputError("That membership doesn’t exist.");
  const [sub] = await db
    .select({ id: subscriptions.id, provider: subscriptions.provider, status: subscriptions.status, email: users.email, plan: subscriptionPlans.name })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(eq(subscriptions.id, subscriptionId));
  if (!sub) throw new AdminInputError("That membership doesn’t exist.");
  if (sub.provider !== "manual") throw new AdminInputError("Only manually added memberships can be ended here.");
  if (sub.status === "canceled" || sub.status === "expired") return;
  await db.transaction(async (tx) => {
    await tx.update(subscriptions).set({ status: "canceled", currentPeriodEnd: new Date() }).where(eq(subscriptions.id, subscriptionId));
    await audit(admin, { action: "subscription.manual_ended", targetType: "subscription", targetId: subscriptionId, summary: `Ended ${sub.email}’s manual ${sub.plan} membership`, details: { from: sub.status } }, { tx, ip: ctx.ip });
  });
}

// ─── Plans ─────────────────────────────────────────────────────────────────────────────────

export const planSchema = z.object({
  name: z.string().trim().min(1, "A name is required.").max(80, "Use at most 80 characters."),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .max(60, "Use at most 60 characters.")
    .refine((v) => v === "" || SLUG_RE.test(v), "Use lowercase letters, digits and single hyphens."),
  description: z.string().trim().max(1000, "Keep the description under 1,000 characters."),
  price: z
    .string()
    .refine((v) => parsePrice(v) !== null, "Enter a price such as 7.99.")
    .transform((v) => parsePrice(v)!),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter currency code such as USD."),
  interval: z.enum(["month", "year"], "Choose monthly or yearly."),
  scope: z.enum(["all_eligible", "selected"], "Choose which books the plan includes."),
  includesNewReleases: z.boolean(),
  allowsDownloads: z.boolean(),
  active: z.boolean(),
  bookIds: z.array(z.string().regex(UUID)).max(2000),
});
export type PlanInput = z.input<typeof planSchema>;

export async function listPlans() {
  const plans = await db.select().from(subscriptionPlans).orderBy(asc(subscriptionPlans.priceCents));
  const ids = plans.map((p) => p.id);
  const [planBooks, counts] = ids.length
    ? await Promise.all([
        db.select().from(subscriptionPlanBooks).where(inArray(subscriptionPlanBooks.planId, ids)),
        db
          .select({ planId: subscriptions.planId, n: sql<number>`count(*)::int` })
          .from(subscriptions)
          .where(and(inArray(subscriptions.planId, ids), inArray(subscriptions.status, ["active", "trialing", "past_due"])))
          .groupBy(subscriptions.planId),
      ])
    : [[], []];
  return plans.map((p) => ({ ...p, bookIds: planBooks.filter((b) => b.planId === p.id).map((b) => b.bookId), liveMembers: counts.find((c) => c.planId === p.id)?.n ?? 0 }));
}

/** Plan details shown to readers. Prices are display-only until a payment provider is approved. */
export async function savePlan(admin: Admin, id: string | null, input: PlanInput, ctx: Ctx = {}) {
  const v = parseWith(planSchema, input);
  if (id && !UUID.test(id)) throw new AdminInputError("That plan doesn’t exist.");
  if (v.price <= 0) throw new AdminInputError("Please correct the highlighted fields.", { price: "A membership plan needs a price above zero." });
  const priceCents = toStoredAmount(v.price, v.currency);
  if (priceCents === null) throw new AdminInputError("Please correct the highlighted fields.", { price: `${v.currency} has no decimal places: enter a whole amount.` });
  const slug = v.slug || slugify(v.name);
  const [clash] = await db.select({ id: subscriptionPlans.id }).from(subscriptionPlans).where(eq(subscriptionPlans.slug, slug));
  if (clash && clash.id !== id) throw new AdminInputError("Please correct the highlighted fields.", { slug: "Another plan uses this slug." });
  const bookIds = v.scope === "selected" ? [...new Set(v.bookIds)] : [];
  if (bookIds.length) {
    const found = await db.select({ id: books.id }).from(books).where(inArray(books.id, bookIds));
    if (found.length !== bookIds.length) throw new AdminInputError("One of the chosen books no longer exists. Reload the page and try again.");
  }
  const values = { name: v.name, slug, description: v.description, priceCents, currency: v.currency, interval: v.interval, intervalCount: 1, scope: v.scope, includesNewReleases: v.includesNewReleases, allowsDownloads: v.allowsDownloads, active: v.active };
  return db.transaction(async (tx) => {
    let planId = id;
    if (id) {
      const [row] = await tx.update(subscriptionPlans).set(values).where(eq(subscriptionPlans.id, id)).returning({ id: subscriptionPlans.id });
      if (!row) throw new AdminInputError("That plan doesn’t exist.");
    } else {
      [{ id: planId }] = await tx.insert(subscriptionPlans).values(values).returning({ id: subscriptionPlans.id });
    }
    await tx.delete(subscriptionPlanBooks).where(eq(subscriptionPlanBooks.planId, planId!));
    if (bookIds.length) await tx.insert(subscriptionPlanBooks).values(bookIds.map((bookId) => ({ planId: planId!, bookId })));
    await audit(admin, { action: id ? "plan.updated" : "plan.created", targetType: "plan", targetId: planId, summary: `${id ? "Edited" : "Created"} the ${v.name} plan`, details: { ...values, books: bookIds.length } }, { tx, ip: ctx.ip });
    return { id: planId! };
  });
}

// ─── Overview ──────────────────────────────────────────────────────────────────────────────

export async function libraryStats() {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const [byStatus, [files], [people], [members], [owned], [saved], recentUsers, recentActions] = await Promise.all([
    db.select({ status: books.status, n: sql<number>`count(*)::int` }).from(books).groupBy(books.status),
    db.execute<{ epub: number; pdf: number; bytes: number }>(sql`select count(*) filter (where format = 'epub')::int as epub, count(*) filter (where format = 'pdf')::int as pdf, coalesce(sum(size_bytes), 0)::bigint::float8 as bytes from book_files`).then((r) => r.rows),
    db
      .select({
        total: sql<number>`count(*)::int`,
        verified: sql<number>`count(*) filter (where ${users.emailVerified})::int`,
        admins: sql<number>`count(*) filter (where ${users.role} = 'admin')::int`,
        newThisWeek: sql<number>`count(*) filter (where ${users.createdAt} >= ${weekAgo})::int`,
      })
      .from(users),
    db
      .select({ live: sql<number>`count(distinct ${subscriptions.userId})::int` })
      .from(subscriptions)
      .where(and(inArray(subscriptions.status, ["active", "trialing", "past_due"]), or(isNull(subscriptions.currentPeriodEnd), gt(subscriptions.currentPeriodEnd, now)))),
    db.select({ n: sql<number>`count(*)::int`, grants: sql<number>`count(*) filter (where ${entitlements.source} = 'grant')::int` }).from(entitlements).where(isNull(entitlements.revokedAt)),
    db.select({ n: sql<number>`count(*)::int` }).from(savedBooks),
    db.select({ id: users.id, email: users.email, name: users.name, createdAt: users.createdAt, emailVerified: users.emailVerified }).from(users).orderBy(desc(users.createdAt)).limit(5),
    db.select().from(adminAuditLog).orderBy(desc(adminAuditLog.createdAt)).limit(8),
  ]);
  const count = (s: string) => byStatus.find((b) => b.status === s)?.n ?? 0;
  return {
    books: { published: count("published"), draft: count("draft"), archived: count("archived") },
    files: { epub: Number(files?.epub ?? 0), pdf: Number(files?.pdf ?? 0), bytes: Number(files?.bytes ?? 0) },
    users: people,
    liveMembers: members.live,
    activeEntitlements: owned.n,
    activeGrants: owned.grants,
    savedBooks: saved.n,
    recentUsers,
    recentActions,
  };
}
