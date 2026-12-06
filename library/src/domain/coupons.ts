/**
 * Discount-code rules for single-book purchases. Pure functions: the checkout loads the
 * coupon, its book list and its usage counts, and these decide whether and how it applies.
 */
export type CouponRule = {
  code: string;
  percentOff: number | null;
  amountOffCents: number | null;
  currency: string | null;
  scope: "all_books" | "selected_books";
  bookIds: string[];
  startsAt: Date | null;
  endsAt: Date | null;
  maxRedemptions: number | null;
  oncePerReader: boolean;
  active: boolean;
};

export type CouponUsage = { total: number; byReader: number };

export type CouponResult = { ok: true; discountCents: number; totalCents: number } | { ok: false; reason: CouponRefusal };

export type CouponRefusal = "inactive" | "not_started" | "expired" | "used_up" | "already_used" | "not_for_this_book" | "wrong_currency" | "too_large";

/** Codes are typed by people: trim, upper-case and drop spaces. The result is then checked against COUPON_CODE. */
export function normaliseCode(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, "");
}

export const COUPON_CODE = /^[A-Z0-9][A-Z0-9-]{2,31}$/;

export function applyCoupon(c: CouponRule, book: { id: string; priceCents: number; currency: string }, usage: CouponUsage, now: Date): CouponResult {
  if (!c.active) return { ok: false, reason: "inactive" };
  if (c.startsAt && now < c.startsAt) return { ok: false, reason: "not_started" };
  if (c.endsAt && now >= c.endsAt) return { ok: false, reason: "expired" };
  if (c.maxRedemptions !== null && usage.total >= c.maxRedemptions) return { ok: false, reason: "used_up" };
  if (c.oncePerReader && usage.byReader > 0) return { ok: false, reason: "already_used" };
  if (c.scope === "selected_books" && !c.bookIds.includes(book.id)) return { ok: false, reason: "not_for_this_book" };
  let discount: number;
  if (c.percentOff !== null) {
    discount = Math.floor((book.priceCents * c.percentOff) / 100);
  } else {
    if (c.currency !== book.currency) return { ok: false, reason: "wrong_currency" };
    discount = c.amountOffCents ?? 0;
  }
  // A paid order must still cost something: a free book is a grant, not a checkout.
  if (discount <= 0 || discount >= book.priceCents) return { ok: false, reason: discount <= 0 ? "not_for_this_book" : "too_large" };
  return { ok: true, discountCents: discount, totalCents: book.priceCents - discount };
}

/** Reader-facing explanation. Deliberately the same for unknown and inactive codes. */
export function couponMessage(reason: CouponRefusal | "unknown"): string {
  switch (reason) {
    case "not_started":
      return "This discount code isn’t valid yet.";
    case "expired":
      return "This discount code has expired.";
    case "used_up":
      return "This discount code has been fully used.";
    case "already_used":
      return "You’ve already used this discount code.";
    case "not_for_this_book":
    case "wrong_currency":
    case "too_large":
      return "This discount code can’t be used for this book.";
    default:
      return "That discount code isn’t valid.";
  }
}
