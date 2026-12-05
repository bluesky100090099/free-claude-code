"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { calmVariant, SEASON_CONFIGS } from "@/domain/seasons/config";
import { SEASONS, type Season } from "@/domain/seasons/schedule";
import { useSeason } from "@/features/seasons/SeasonProvider";
import { AmbienceEngine } from "./engine";

export type Soundscape = "season" | Season | "quiet";

export type AudioPrefs = {
  /** The user has chosen to hear ambience. Never true until they opt in. */
  enabled: boolean;
  muted: boolean;
  volume: number;
  soundscape: Soundscape;
  uiSounds: boolean;
  uiVolume: number;
  /** Lower ambience automatically while a book is open. */
  duckInReader: boolean;
};

const DEFAULTS: AudioPrefs = {
  enabled: false,
  muted: false,
  volume: 0.55,
  soundscape: "season",
  uiSounds: true,
  uiVolume: 0.5,
  duckInReader: true,
};
const KEY = "ll.audio.v1";

type Ctx = {
  prefs: AudioPrefs;
  setPrefs: (patch: Partial<AudioPrefs>) => void;
  /** Turn ambience on. Call only from a user gesture. */
  enable: () => Promise<void>;
  disable: () => void;
  toggleMute: () => void;
  supported: boolean;
  playing: boolean;
  setReaderOpen: (open: boolean) => void;
  playPageTurn: () => void;
  layersLabel: string;
};

const AudioContextReact = createContext<Ctx | null>(null);

export function AudioProvider({ children }: { children: ReactNode }) {
  const { season, prefs: env } = useSeason();
  const engine = useRef<AmbienceEngine | null>(null);
  const [prefs, setPrefsState] = useState<AudioPrefs>(DEFAULTS);
  const [playing, setPlaying] = useState(false);
  const [supported, setSupported] = useState(true);
  const [readerOpen, setReaderOpen] = useState(false);

  useEffect(() => {
    let stored: Partial<AudioPrefs> = {};
    try {
      stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<AudioPrefs>;
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration from localStorage
    setPrefsState({ ...DEFAULTS, ...stored });
    setSupported(typeof window.AudioContext !== "undefined" || "webkitAudioContext" in window);
    return () => engine.current?.dispose();
  }, []);

  const setPrefs = useCallback((patch: Partial<AudioPrefs>) => {
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const layers = useMemo(() => {
    if (prefs.soundscape === "quiet") return [];
    const s = prefs.soundscape === "season" ? season : prefs.soundscape;
    const cfg = env.calm ? calmVariant(SEASON_CONFIGS[s]) : SEASON_CONFIGS[s];
    return cfg.audio;
  }, [prefs.soundscape, season, env.calm]);

  const start = useCallback(async () => {
    engine.current ??= new AmbienceEngine();
    const ok = await engine.current.start();
    setPlaying(ok);
    return ok;
  }, []);

  const enable = useCallback(async () => {
    setPrefs({ enabled: true, muted: false });
    await start();
  }, [setPrefs, start]);

  const disable = useCallback(() => {
    setPrefs({ enabled: false });
    void engine.current?.suspend();
    setPlaying(false);
  }, [setPrefs]);

  // A returning visitor who opted in before: resume on their first interaction with the
  // page. Browsers block audio before a gesture, and we never try to get around that.
  useEffect(() => {
    if (!prefs.enabled || playing) return;
    const resume = () => void start();
    window.addEventListener("pointerdown", resume, { once: true });
    window.addEventListener("keydown", resume, { once: true });
    return () => {
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
    };
  }, [prefs.enabled, playing, start]);

  // Keep the engine in sync with preferences.
  useEffect(() => {
    const e = engine.current;
    if (!e || !playing) return;
    e.setMuted(prefs.muted);
    e.setAmbienceVolume(prefs.volume);
    e.setUiVolume(prefs.uiSounds ? prefs.uiVolume : 0);
    e.setDucked(readerOpen && prefs.duckInReader);
    e.setLayers(layers);
  }, [playing, prefs, layers, readerOpen]);

  // Pause entirely while the tab is hidden.
  useEffect(() => {
    const onVis = () => {
      if (!engine.current || !prefs.enabled) return;
      if (document.hidden) void engine.current.suspend().then(() => setPlaying(false));
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [prefs.enabled]);

  const value = useMemo<Ctx>(
    () => ({
      prefs,
      setPrefs,
      enable,
      disable,
      toggleMute: () => setPrefs({ muted: !prefs.muted }),
      supported,
      playing,
      setReaderOpen,
      playPageTurn: () => {
        if (prefs.uiSounds && !prefs.muted) engine.current?.playPageTurn();
      },
      layersLabel: layers.map((l) => l.label).join(", "),
    }),
    [prefs, setPrefs, enable, disable, supported, playing, layers],
  );

  return <AudioContextReact.Provider value={value}>{children}</AudioContextReact.Provider>;
}

export function useAmbience() {
  const ctx = useContext(AudioContextReact);
  if (!ctx) throw new Error("useAmbience must be used inside <AudioProvider>");
  return ctx;
}

export const SOUNDSCAPE_OPTIONS: { value: Soundscape; label: string }[] = [
  { value: "season", label: "Match the season" },
  ...SEASONS.map((s) => ({ value: s as Soundscape, label: `${SEASON_CONFIGS[s].label} soundscape` })),
  { value: "quiet", label: "Quiet (no ambience)" },
];
