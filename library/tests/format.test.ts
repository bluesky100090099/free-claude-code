import { describe, expect, it } from "vitest";
import { formatPrice, priceInputValue } from "@/lib/format";
import { parsePrice, toStoredAmount } from "@/server/admin/errors";
import { fromDecimal, toDecimal } from "@/server/payments/provider";

describe("prices in zero-decimal currencies", () => {
  it("are entered, stored, shown and sent to providers in whole units", () => {
    expect(toStoredAmount(parsePrice("1500")!, "JPY")).toBe(1500);
    expect(toStoredAmount(parsePrice("15.50")!, "JPY")).toBeNull();
    expect(formatPrice(1500, "JPY")).toBe("¥1,500");
    expect(priceInputValue(1500, "JPY")).toBe("1500");
    expect(toDecimal(1500, "JPY")).toBe("1500");
    expect(fromDecimal("1500", "JPY")).toBe(1500);
  });

  it("two-decimal currencies keep hundredths", () => {
    expect(toStoredAmount(parsePrice("4.99")!, "EUR")).toBe(499);
    expect(formatPrice(499, "EUR")).toBe("€4.99");
    expect(priceInputValue(499, "MAD")).toBe("4.99");
    expect(formatPrice(0, "USD")).toBe("Free");
  });
});
