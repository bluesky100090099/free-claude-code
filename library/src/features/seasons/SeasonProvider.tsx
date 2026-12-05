"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { guessHemisphere, seasonForDate, type Hemisphere, type Season, type SeasonSchedule } from "@/domain/seasons/schedule";
import { SEASON_CONFIGS } from "@/domain/seasons/config";
import { DEFAULT_PREFS, loadPrefs, savePrefs, type EnvironmentPrefs } from "./preferences";

export type EnvironmentServerSettings = {
  schedule: SeasonSchedule;
  fallbackSeason: Season;
  forcedSeason: Season | null;
};

export type Transition = { from: Season; to: Season; startedAt: number; durationMs: number } | null;

type Ctx = {
  prefs: EnvironmentPrefs;
  setPrefs: (patch: Partial<EnvironmentPrefs>) => void;
  /** Season currently shown (the target of a running transition). */
  season: Season;
  hemisphere: Hemisphere;
  transition: Transition;
  skipTransition: () => void;
  /** While true, automatic changes are deferred (e.g. a book is open). */
  setReading: (reading: boolean) => void;
  reducedMotion: boolean;
  hydrated: boolean;
};

const SeasonContext = createContext<Ctx | null>(null);

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

export function SeasonProvider({ settings, accountHemisphere = null, children }: { settings: EnvironmentServerSettings; accountHemisphere?: Hemisphere | null; children: ReactNode }) {
  const [prefs, setPrefsState] = useState<EnvironmentPrefs>(DEFAULT_PREFS);
  const [hydrated, setHydrated] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const reading = useRef(false);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    // Client-only preferences are read after mount so server and client markup agree.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration from localStorage
    setPrefsState(loadPrefs());
    setHydrated(true);
  }, []);

  const setPrefs = useCallback((patch: Partial<EnvironmentPrefs>) => {
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  const hemisphere: Hemisphere =
    // A choice made on this device wins, then the account setting, then the time zone.
    prefs.hemisphere ?? accountHemisphere ?? (hydrated ? guessHemisphere(Intl.DateTimeFormat().resolvedOptions().timeZone) : "northern");

  // Re-evaluate the calendar every 15 minutes, but never while a book is open.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!reading.current) setNow(Date.now());
    }, 15 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);

  const target: Season = useMemo(() => {
    if (settings.forcedSeason) return settings.forcedSeason;
    if (!hydrated) return settings.fallbackSeason;
    if (prefs.mode === "manual") return prefs.manualSeason;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return seasonForDate(new Date(now), hemisphere, settings.schedule, tz);
  }, [settings, hydrated, prefs.mode, prefs.manualSeason, hemisphere, now]);

  const [shown, setShown] = useState<Season>(target);
  const [transition, setTransition] = useState<Transition>(null);
  // False until the first client-side season is applied: that one replaces the server
  // fallback instantly instead of animating.
  const settled = useRef(false);

  useEffect(() => {
    if (target === shown) {
      if (hydrated) settled.current = true;
      return;
    }
    const animate = settled.current && prefs.transitions && prefs.animations && !reducedMotion;
    setTransition(
      animate
        ? { from: shown, to: target, startedAt: performance.now(), durationMs: SEASON_CONFIGS[target].transition.durationMs }
        : null,
    );
    setShown(target);
    if (hydrated) settled.current = true;
  }, [target, shown, hydrated, prefs.transitions, prefs.animations, reducedMotion]);

  useEffect(() => {
    if (!transition) return;
    const id = window.setTimeout(() => setTransition(null), transition.durationMs);
    return () => window.clearTimeout(id);
  }, [transition]);

  const value = useMemo<Ctx>(
    () => ({
      prefs,
      setPrefs,
      season: shown,
      hemisphere,
      transition,
      skipTransition: () => setTransition(null),
      setReading: (r) => {
        reading.current = r;
      },
      reducedMotion,
      hydrated,
    }),
    [prefs, setPrefs, shown, hemisphere, transition, reducedMotion, hydrated],
  );

  return <SeasonContext.Provider value={value}>{children}</SeasonContext.Provider>;
}

export function useSeason() {
  const ctx = useContext(SeasonContext);
  if (!ctx) throw new Error("useSeason must be used inside <SeasonProvider>");
  return ctx;
}
