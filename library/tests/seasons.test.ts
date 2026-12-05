import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCHEDULE,
  guessHemisphere,
  seasonForDate,
  validateSchedule,
} from "@/domain/seasons/schedule";
import {
  calmVariant,
  LIGHTNING_MAX_PEAK,
  LIGHTNING_MIN_INTERVAL_SEC,
  SEASON_CONFIGS,
} from "@/domain/seasons/config";

describe("seasonForDate", () => {
  it("resolves northern seasons", () => {
    expect(seasonForDate(new Date("2026-01-15T12:00Z"), "northern")).toBe("winter");
    expect(seasonForDate(new Date("2026-04-15T12:00Z"), "northern")).toBe("spring");
    expect(seasonForDate(new Date("2026-07-15T12:00Z"), "northern")).toBe("summer");
    expect(seasonForDate(new Date("2026-10-15T12:00Z"), "northern")).toBe("autumn");
    expect(seasonForDate(new Date("2026-12-25T12:00Z"), "northern")).toBe("winter");
  });

  it("flips for the southern hemisphere", () => {
    expect(seasonForDate(new Date("2026-01-15T12:00Z"), "southern")).toBe("summer");
    expect(seasonForDate(new Date("2026-07-15T12:00Z"), "southern")).toBe("winter");
  });

  it("switches exactly on the configured start date", () => {
    expect(seasonForDate(new Date("2026-03-19T12:00Z"), "northern")).toBe("winter");
    expect(seasonForDate(new Date("2026-03-20T00:00Z"), "northern")).toBe("spring");
  });

  it("honours custom (e.g. meteorological) schedules and time zones", () => {
    const meteo = {
      ...DEFAULT_SCHEDULE,
      northern: { spring: "03-01", summer: "06-01", autumn: "09-01", winter: "12-01" },
    };
    expect(seasonForDate(new Date("2026-03-05T12:00Z"), "northern", meteo)).toBe("spring");
    // 23:30 UTC on Feb 28 is already March 1 in Tokyo.
    expect(seasonForDate(new Date("2026-02-28T23:30Z"), "northern", meteo, "Asia/Tokyo")).toBe("spring");
  });

  it("validates schedules", () => {
    expect(validateSchedule(DEFAULT_SCHEDULE)).toEqual([]);
    const bad = { ...DEFAULT_SCHEDULE, northern: { spring: "02-30", summer: "06-21", autumn: "06-21", winter: "x" } };
    expect(validateSchedule(bad)).toHaveLength(3);
  });

  it("guesses hemisphere from a time zone", () => {
    expect(guessHemisphere("Australia/Sydney")).toBe("southern");
    expect(guessHemisphere("America/Sao_Paulo")).toBe("southern");
    expect(guessHemisphere("Europe/Paris")).toBe("northern");
    expect(guessHemisphere(undefined)).toBe("northern");
  });
});

describe("season configs", () => {
  it("keeps lightning within photosensitivity limits", () => {
    for (const c of Object.values(SEASON_CONFIGS)) {
      if (!c.weather.lightning) continue;
      expect(c.weather.lightning.peak).toBeLessThanOrEqual(LIGHTNING_MAX_PEAK);
      expect(c.weather.lightning.minIntervalSec).toBeGreaterThanOrEqual(LIGHTNING_MIN_INTERVAL_SEC);
    }
  });

  it("keeps transitions within 10–20 seconds", () => {
    for (const c of Object.values(SEASON_CONFIGS)) {
      expect(c.transition.durationMs).toBeGreaterThanOrEqual(10_000);
      expect(c.transition.durationMs).toBeLessThanOrEqual(20_000);
    }
  });

  it("keeps thunder quiet", () => {
    for (const c of Object.values(SEASON_CONFIGS)) {
      for (const l of c.audio) if (l.kind === "thunder") expect(l.gain).toBeLessThanOrEqual(0.4);
    }
  });

  it("calm variant removes weather, wildlife and thunder", () => {
    const calm = calmVariant(SEASON_CONFIGS.winter);
    expect(calm.weather.particles).toHaveLength(0);
    expect(calm.weather.lightning).toBeNull();
    expect(calm.audio.some((l) => l.kind === "thunder")).toBe(false);
  });
});
