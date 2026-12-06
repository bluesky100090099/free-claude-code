import { describe, expect, it } from "vitest";
import { applyCoupon, COUPON_CODE, couponMessage, normaliseCode, type CouponRule } from "@/domain/coupons";

const now = new Date("2026-12-06T12:00:00Z");
const book = { id: "b1", priceCents: 1000, currency: "EUR" };
const base: CouponRule = { code: "SAVE10", percentOff: 10, amountOffCents: null, currency: null, scope: "all_books", bookIds: [], startsAt: null, endsAt: null, maxRedemptions: null, oncePerReader: true, active: true };
const fresh = { total: 0, byReader: 0 };

describe("discount codes", () => {
  it("normalises what people type and checks the format", () => {
    expect(normaliseCode("  save 10 ")).toBe("SAVE10");
    expect(COUPON_CODE.test("AUTUMN-READS")).toBe(true);
    expect(COUPON_CODE.test("-BAD")).toBe(false);
    expect(COUPON_CODE.test("AB")).toBe(false);
    expect(COUPON_CODE.test("DROP;TABLE")).toBe(false);
  });

  it("takes a percentage off, rounding the discount down", () => {
    expect(applyCoupon(base, book, fresh, now)).toEqual({ ok: true, discountCents: 100, totalCents: 900 });
    expect(applyCoupon({ ...base, percentOff: 15 }, { ...book, priceCents: 999 }, fresh, now)).toEqual({ ok: true, discountCents: 149, totalCents: 850 });
  });

  it("takes a fixed amount off only in its own currency", () => {
    const fixed = { ...base, percentOff: null, amountOffCents: 250, currency: "EUR" };
    expect(applyCoupon(fixed, book, fresh, now)).toEqual({ ok: true, discountCents: 250, totalCents: 750 });
    expect(applyCoupon(fixed, { ...book, currency: "USD" }, fresh, now)).toEqual({ ok: false, reason: "wrong_currency" });
  });

  it("never makes a book free or negative", () => {
    const big = { ...base, percentOff: null, amountOffCents: 1000, currency: "EUR" };
    expect(applyCoupon(big, book, fresh, now)).toEqual({ ok: false, reason: "too_large" });
    expect(applyCoupon({ ...big, amountOffCents: 5000 }, book, fresh, now)).toEqual({ ok: false, reason: "too_large" });
    // 10% of 5 cents rounds to nothing: refused rather than a zero discount.
    expect(applyCoupon(base, { ...book, priceCents: 5 }, fresh, now).ok).toBe(false);
  });

  it("respects dates, switches, limits and the book list", () => {
    expect(applyCoupon({ ...base, active: false }, book, fresh, now)).toEqual({ ok: false, reason: "inactive" });
    expect(applyCoupon({ ...base, startsAt: new Date("2026-12-07T00:00:00Z") }, book, fresh, now)).toEqual({ ok: false, reason: "not_started" });
    expect(applyCoupon({ ...base, endsAt: now }, book, fresh, now)).toEqual({ ok: false, reason: "expired" });
    expect(applyCoupon({ ...base, maxRedemptions: 3 }, book, { total: 3, byReader: 0 }, now)).toEqual({ ok: false, reason: "used_up" });
    expect(applyCoupon(base, book, { total: 1, byReader: 1 }, now)).toEqual({ ok: false, reason: "already_used" });
    expect(applyCoupon({ ...base, oncePerReader: false }, book, { total: 1, byReader: 1 }, now).ok).toBe(true);
    expect(applyCoupon({ ...base, scope: "selected_books", bookIds: ["other"] }, book, fresh, now)).toEqual({ ok: false, reason: "not_for_this_book" });
    expect(applyCoupon({ ...base, scope: "selected_books", bookIds: ["b1"] }, book, fresh, now).ok).toBe(true);
  });

  it("gives the same message for unknown and switched-off codes", () => {
    expect(couponMessage("inactive")).toBe(couponMessage("unknown"));
  });
});
