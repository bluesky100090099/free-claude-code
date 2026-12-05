import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db/client";
import { siteSettings } from "@/server/db/schema";
import { DEFAULT_SCHEDULE, SEASONS, validateSchedule, type SeasonSchedule } from "@/domain/seasons/schedule";

const monthDay = z.string().regex(/^\d{2}-\d{2}$/);
const starts = z.object({ winter: monthDay, spring: monthDay, summer: monthDay, autumn: monthDay });

export const environmentSettingsSchema = z
  .object({
    schedule: z.object({ northern: starts, southern: starts }),
    /** Season shown to visitors who turn automatic changes off and haven't chosen one. */
    fallbackSeason: z.enum(SEASONS),
    /** Lets the owner pin one season for everybody (e.g. a winter launch campaign). */
    forcedSeason: z.enum(SEASONS).nullable(),
  })
  .superRefine((v, ctx) => {
    for (const msg of validateSchedule(v.schedule)) ctx.addIssue({ code: "custom", message: msg });
  });

export type EnvironmentSettings = z.infer<typeof environmentSettingsSchema> & { schedule: SeasonSchedule };

export const DEFAULT_ENVIRONMENT: EnvironmentSettings = {
  schedule: DEFAULT_SCHEDULE,
  fallbackSeason: "autumn",
  forcedSeason: null,
};

const KEY = "environment";

export async function getEnvironmentSettings(): Promise<EnvironmentSettings> {
  try {
    const [row] = await db.select().from(siteSettings).where(eq(siteSettings.key, KEY));
    const parsed = environmentSettingsSchema.safeParse(row?.value);
    return parsed.success ? parsed.data : DEFAULT_ENVIRONMENT;
  } catch (e) {
    // The environment is decorative: never take the site down because of it.
    console.error("Failed to load environment settings", e);
    return DEFAULT_ENVIRONMENT;
  }
}

export async function saveEnvironmentSettings(value: EnvironmentSettings) {
  const data = environmentSettingsSchema.parse(value);
  await db
    .insert(siteSettings)
    .values({ key: KEY, value: data })
    .onConflictDoUpdate({ target: siteSettings.key, set: { value: data } });
}
