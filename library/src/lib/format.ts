export function formatPrice(cents: number, currency = "USD", locale = "en-US"): string {
  if (cents === 0) return "Free";
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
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
