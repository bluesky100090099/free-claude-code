/** Automatic season selection from hemisphere + admin-configurable calendar dates. */

export const SEASONS = ["winter", "spring", "summer", "autumn"] as const;
export type Season = (typeof SEASONS)[number];
export type Hemisphere = "northern" | "southern";

/** "MM-DD" start date of each season. */
export type SeasonStarts = Record<Season, string>;
export type SeasonSchedule = Record<Hemisphere, SeasonStarts>;

export const DEFAULT_SCHEDULE: SeasonSchedule = {
  northern: { spring: "03-20", summer: "06-21", autumn: "09-22", winter: "12-21" },
  southern: { autumn: "03-20", winter: "06-21", spring: "09-22", summer: "12-21" },
};

const MMDD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function isValidMonthDay(v: string): boolean {
  if (!MMDD.test(v)) return false;
  const [m, d] = v.split("-").map(Number);
  const daysIn = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return d <= daysIn;
}

/** Validate a schedule: four valid, distinct dates per hemisphere. */
export function validateSchedule(s: SeasonSchedule): string[] {
  const errors: string[] = [];
  for (const h of ["northern", "southern"] as const) {
    const seen = new Set<string>();
    for (const season of SEASONS) {
      const v = s[h]?.[season];
      if (typeof v !== "string" || !isValidMonthDay(v)) {
        errors.push(`${h}.${season}: expected MM-DD, got ${JSON.stringify(v)}`);
      } else if (seen.has(v)) {
        errors.push(`${h}.${season}: duplicate start date ${v}`);
      } else seen.add(v);
    }
  }
  return errors;
}

/** Season in effect on `date` (evaluated in the given IANA time zone, default UTC). */
export function seasonForDate(
  date: Date,
  hemisphere: Hemisphere,
  schedule: SeasonSchedule = DEFAULT_SCHEDULE,
  timeZone = "UTC",
): Season {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const mm = parts.find((p) => p.type === "month")!.value;
  const dd = parts.find((p) => p.type === "day")!.value;
  const today = `${mm}-${dd}`;

  const starts = SEASONS.map((s) => ({ s, at: schedule[hemisphere][s] })).sort((a, b) =>
    a.at.localeCompare(b.at),
  );
  // The latest start on or before today; if none, the season that started last year.
  let current = starts[starts.length - 1].s;
  for (const { s, at } of starts) if (at <= today) current = s;
  return current;
}

/** Best guess of hemisphere from a time zone, used only as a default the user can change. */
export function guessHemisphere(timeZone: string | undefined): Hemisphere {
  if (!timeZone) return "northern";
  const southern = [
    /^Australia\//,
    /^Pacific\/(Auckland|Chatham|Fiji|Tongatapu|Apia|Noumea|Efate)/,
    /^America\/(Argentina|Santiago|Sao_Paulo|Montevideo|Asuncion|La_Paz|Lima|Punta_Arenas)/,
    /^Africa\/(Johannesburg|Maputo|Harare|Lusaka|Windhoek|Gaborone|Maseru|Mbabane|Antananarivo|Blantyre)/,
    /^Indian\/(Mauritius|Reunion|Antananarivo)/,
    /^Antarctica\//,
  ];
  return southern.some((r) => r.test(timeZone)) ? "southern" : "northern";
}
