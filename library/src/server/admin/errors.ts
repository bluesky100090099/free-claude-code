import { ZERO_DECIMAL } from "@/lib/format";
import type { z } from "zod";

/**
 * A request an administrator can fix: invalid input, or a change the current state doesn't
 * allow (publishing a book without a file, deleting a contributor still credited on a book).
 * The message is shown to the administrator as-is; `fields` maps form fields to messages.
 */
export class AdminInputError extends Error {
  constructor(
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

export function fromZod(error: z.ZodError, message = "Please correct the highlighted fields."): AdminInputError {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    fields[key] ??= issue.message;
  }
  return new AdminInputError(message, fields);
}

export function parseWith<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw fromZod(r.error);
  return r.data;
}

/** Slugs used in URLs: lowercase letters, digits and single hyphens. */
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100)
    .replace(/-+$/g, "");
}

/**
 * Converts parsePrice's hundredths into the currency's stored unit: hundredths for most
 * currencies, whole units for zero-decimal ones (JPY "1500" → 1500, not 150000).
 * Returns null when a zero-decimal currency was given decimals.
 */
export function toStoredAmount(hundredths: number, currency: string): number | null {
  if (!ZERO_DECIMAL.has(currency.toUpperCase())) return hundredths;
  return hundredths % 100 === 0 ? hundredths / 100 : null;
}

/** "4.99" → 499. Rejects negatives, more than two decimals and absurd amounts. */
export function parsePrice(input: string): number | null {
  const t = input.trim();
  if (t === "") return 0;
  if (!/^\d{1,6}(?:[.,]\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ""] = t.replace(",", ".").split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}
