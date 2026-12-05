import { z } from "zod";

/** Format-neutral reading positions. EPUB positions use chapter index, not URLs. */
export const locatorSchema = z.discriminatedUnion("format", [
  z.object({ format: z.literal("epub"), chapterIndex: z.number().int().min(0).max(10_000), progress: z.number().min(0).max(1) }),
  z.object({ format: z.literal("pdf"), page: z.number().int().min(1).max(100_000) }),
]);

export const progressSchema = z.object({ locator: locatorSchema, percent: z.number().min(0).max(100) });
export const bookmarkSchema = z.object({ locator: locatorSchema, label: z.string().trim().max(200).default("") });
