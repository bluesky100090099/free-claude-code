import "server-only";
import { and, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { COUPON_CODE, normaliseCode } from "@/domain/coupons";
import { db } from "@/server/db/client";
import { books, couponBooks, coupons, orders } from "@/server/db/schema";
import { audit } from "./audit";
import { AdminInputError, parsePrice, parseWith, toStoredAmount } from "./errors";
import type { Admin } from "./guard";

type Ctx = { ip?: string | null };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIX = "Please correct the highlighted fields.";

/*
 * Discount codes. A code's terms can't be edited after creation, only switched off: orders
 * keep a reference to the code they used, so changing its terms would rewrite history.
 * To change a discount, switch the old code off and create a new one.
 */

export async function listCoupons() {
  const now = new Date();
  const rows = await db.select().from(coupons).orderBy(desc(coupons.createdAt));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [usage, links] = await Promise.all([
    db
      .select({
        couponId: orders.couponId,
        paid: sql<number>`(count(*) filter (where ${orders.status} = 'paid'))::int`,
        open: sql<number>`(count(*) filter (where ${orders.status} = 'pending' and ${orders.expiresAt} > ${now}))::int`,
        refunded: sql<number>`(count(*) filter (where ${orders.status} = 'refunded'))::int`,
        discountPaid: sql<number>`(coalesce(sum(${orders.discountCents}) filter (where ${orders.status} = 'paid'), 0))::int`,
      })
      .from(orders)
      .where(and(inArray(orders.couponId, ids), or(eq(orders.status, "paid"), eq(orders.status, "refunded"), and(eq(orders.status, "pending"), gt(orders.expiresAt, now)))))
      .groupBy(orders.couponId),
    db.select({ couponId: couponBooks.couponId, title: books.title }).from(couponBooks).innerJoin(books, eq(books.id, couponBooks.bookId)).where(inArray(couponBooks.couponId, ids)),
  ]);
  return rows.map((c) => {
    const u = usage.find((x) => x.couponId === c.id);
    return {
      ...c,
      books: links.filter((l) => l.couponId === c.id).map((l) => l.title),
      paid: u?.paid ?? 0,
      open: u?.open ?? 0,
      refunded: u?.refunded ?? 0,
      discountPaid: u?.discountPaid ?? 0,
    };
  });
}

const dateField = z
  .string()
  .trim()
  .transform((s, ctx) => {
    if (s === "") return null;
    // datetime-local sends "YYYY-MM-DDTHH:mm" with no zone; it is read as UTC, as the form says.
    const d = new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s) ? `${s}Z` : s);
    if (Number.isNaN(d.getTime())) {
      ctx.addIssue({ code: "custom", message: "Enter a valid date." });
      return z.NEVER;
    }
    return d;
  });

const couponSchema = z
  .object({
    code: z.string().transform(normaliseCode).pipe(z.string().regex(COUPON_CODE, "3–32 letters, digits or dashes, starting with a letter or digit.")),
    description: z.string().trim().max(200),
    kind: z.enum(["percent", "amount"]),
    percent: z.string().trim(),
    amount: z.string().trim(),
    currency: z.string().trim().toUpperCase(),
    scope: z.enum(["all_books", "selected_books"]),
    bookIds: z.array(z.string().regex(UUID)).max(500),
    startsAt: dateField,
    endsAt: dateField,
    maxRedemptions: z.string().trim(),
    oncePerReader: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "percent" && !/^\d{1,2}$/.test(v.percent)) ctx.addIssue({ code: "custom", path: ["percent"], message: "A whole percentage from 1 to 90." });
    if (v.kind === "percent" && /^\d{1,2}$/.test(v.percent) && (Number(v.percent) < 1 || Number(v.percent) > 90)) ctx.addIssue({ code: "custom", path: ["percent"], message: "A whole percentage from 1 to 90." });
    if (v.kind === "amount") {
      if (!/^[A-Z]{3}$/.test(v.currency)) ctx.addIssue({ code: "custom", path: ["currency"], message: "A three-letter currency code, e.g. EUR." });
      const p = parsePrice(v.amount);
      if (p === null || p <= 0) ctx.addIssue({ code: "custom", path: ["amount"], message: "An amount above zero, e.g. 2.50." });
    }
    if (v.maxRedemptions !== "" && !/^\d{1,6}$/.test(v.maxRedemptions)) ctx.addIssue({ code: "custom", path: ["maxRedemptions"], message: "A whole number, or leave empty for no limit." });
    if (v.maxRedemptions !== "" && Number(v.maxRedemptions) < 1) ctx.addIssue({ code: "custom", path: ["maxRedemptions"], message: "At least 1, or leave empty for no limit." });
    if (v.startsAt && v.endsAt && v.endsAt <= v.startsAt) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "The end must be after the start." });
    if (v.scope === "selected_books" && v.bookIds.length === 0) ctx.addIssue({ code: "custom", path: ["bookIds"], message: "Choose at least one book." });
  });

export type CouponInput = z.input<typeof couponSchema>;

export async function createCoupon(admin: Admin, input: CouponInput, ctx: Ctx = {}) {
  const v = parseWith(couponSchema, input);
  let amountOffCents: number | null = null;
  if (v.kind === "amount") {
    amountOffCents = toStoredAmount(parsePrice(v.amount)!, v.currency);
    if (amountOffCents === null) throw new AdminInputError(FIX, { amount: `${v.currency} has no decimal places: enter a whole amount.` });
  }
  const [clash] = await db.select({ id: coupons.id }).from(coupons).where(eq(coupons.code, v.code));
  if (clash) throw new AdminInputError(FIX, { code: "A code with this name already exists." });
  const bookIds = v.scope === "selected_books" ? [...new Set(v.bookIds)] : [];
  if (bookIds.length) {
    const found = await db.select({ id: books.id }).from(books).where(inArray(books.id, bookIds));
    if (found.length !== bookIds.length) throw new AdminInputError("One of the chosen books no longer exists. Reload the page and try again.");
  }
  const values = {
    code: v.code,
    description: v.description,
    percentOff: v.kind === "percent" ? Number(v.percent) : null,
    amountOffCents,
    currency: v.kind === "amount" ? v.currency : null,
    scope: v.scope,
    startsAt: v.startsAt,
    endsAt: v.endsAt,
    maxRedemptions: v.maxRedemptions === "" ? null : Number(v.maxRedemptions),
    oncePerReader: v.oncePerReader,
    active: true,
  };
  return db.transaction(async (tx) => {
    const [{ id }] = await tx.insert(coupons).values(values).returning({ id: coupons.id });
    if (bookIds.length) await tx.insert(couponBooks).values(bookIds.map((bookId) => ({ couponId: id, bookId })));
    await audit(admin, { action: "coupon.created", targetType: "coupon", targetId: id, summary: `Created discount code ${v.code}`, details: { ...values, books: bookIds.length } }, { tx, ip: ctx.ip });
    return { id, code: v.code };
  });
}

export async function setCouponActive(admin: Admin, id: string, active: boolean, ctx: Ctx = {}) {
  if (!UUID.test(id)) throw new AdminInputError("That discount code doesn’t exist.");
  return db.transaction(async (tx) => {
    const [row] = await tx.update(coupons).set({ active, updatedAt: new Date() }).where(eq(coupons.id, id)).returning({ code: coupons.code });
    if (!row) throw new AdminInputError("That discount code doesn’t exist.");
    await audit(admin, { action: active ? "coupon.activated" : "coupon.deactivated", targetType: "coupon", targetId: id, summary: `${active ? "Switched on" : "Switched off"} discount code ${row.code}` }, { tx, ip: ctx.ip });
    return row;
  });
}
