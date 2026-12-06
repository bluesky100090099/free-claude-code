import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { audit } from "@/server/admin/audit";
import { AdminInputError } from "@/server/admin/errors";
import type { Admin } from "@/server/admin/guard";
import { db } from "@/server/db/client";
import { siteSettings } from "@/server/db/schema";

/*
 * Store-wide settings the owner chooses in the admin. Nothing here is assumed: until the
 * owner picks a default currency the store reports it as not chosen, and the launch
 * checklist says so. Prices themselves live on each book and membership plan.
 */

const KEY = "store";
export const CURRENCY_RE = /^[A-Z]{3}$/;

export type StoreSettings = {
  /** ISO 4217 code used for new books and plans; null until the owner chooses one. */
  defaultCurrency: string | null;
};

const stored = z.object({ defaultCurrency: z.string().regex(CURRENCY_RE).nullable().default(null) }).partial();

export async function getStoreSettings(): Promise<StoreSettings> {
  const [row] = await db.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, KEY));
  const parsed = stored.safeParse(row?.value ?? {});
  return { defaultCurrency: parsed.success ? (parsed.data.defaultCurrency ?? null) : null };
}

/** The currency for a new book or plan: the owner's default, else a placeholder flagged on the checklist. */
export async function currencyForNewItems(): Promise<string> {
  return (await getStoreSettings()).defaultCurrency ?? "USD";
}

export async function saveStoreSettings(admin: Admin, input: { defaultCurrency: string }, ctx: { ip?: string | null } = {}) {
  const code = input.defaultCurrency.trim().toUpperCase();
  if (!CURRENCY_RE.test(code)) {
    throw new AdminInputError("Please correct the highlighted fields.", { defaultCurrency: "Use a three-letter ISO currency code, for example MAD, EUR or USD." });
  }
  const before = await getStoreSettings();
  await db.transaction(async (tx) => {
    await tx
      .insert(siteSettings)
      .values({ key: KEY, value: { defaultCurrency: code } })
      .onConflictDoUpdate({ target: siteSettings.key, set: { value: { defaultCurrency: code } } });
    await audit(admin, { action: "settings.store_updated", targetType: "settings", targetId: null, summary: `Default store currency set to ${code}`, details: { before: before.defaultCurrency, after: code } }, { tx, ip: ctx.ip });
  });
}
