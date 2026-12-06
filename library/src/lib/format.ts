/**
 * Currencies stored and charged in whole units (no minor unit), matching how the payment
 * providers in this project send them. Every other currency is stored in hundredths.
 */
export const ZERO_DECIMAL = new Set(["JPY", "HUF", "TWD", "KRW", "VND", "CLP", "ISK", "UGX", "XAF", "XOF"]);

export function minorUnitsPerMajor(currency: string): number {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? 1 : 100;
}

/** Stored amount → the plain decimal text shown in admin inputs and structured data ("4.99", "1500"). */
export function priceInputValue(minor: number, currency: string): string {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? String(minor) : (minor / 100).toFixed(2);
}

export function formatPrice(cents: number, currency = "USD", locale = "en-US"): string {
  if (cents === 0) return "Free";
  const zero = ZERO_DECIMAL.has(currency.toUpperCase());
  return new Intl.NumberFormat(locale, { style: "currency", currency, ...(zero ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) }).format(cents / minorUnitsPerMajor(currency));
}

export function formatDate(iso: string | Date | null | undefined, locale = "en-US"): string {
  if (!iso) return "";
  const d = typeof iso === "string" ? new Date(`${iso.length === 10 ? `${iso}T00:00:00Z` : iso}`) : iso;
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(d);
}

export function authorLine(authors: string[]): string {
  if (authors.length <= 1) return authors[0] ?? "";
  return `${authors.slice(0, -1).join(", ")} & ${authors[authors.length - 1]}`;
}
