/**
 * Data-only seasonal environment definitions. The 3D scene, the audio engine and
 * the UI all read from these objects, so a season is fully described here and
 * nothing else needs to change to tune one.
 */
import type { Season } from "./schedule";

export type ParticleKind = "snow" | "rain" | "leaves" | "petals" | "pollen" | "fireflies";

export type ParticleLayer = {
  kind: ParticleKind;
  /** Particle count on the full-quality tier. The low tier uses `count * lowFactor`. */
  count: number;
  /** Fall speed in units/second. */
  speed: number;
  /** Horizontal drift strength. */
  drift: number;
  size: number;
  colors: readonly string[];
};

export type AudioLayerKind =
  | "rain"
  | "wind"
  | "thunder"
  | "birds"
  | "water"
  | "leaves"
  | "crickets"
  | "garden";

export type AudioLayer = {
  /** Stable id; an uploaded licensed recording can replace this layer by id. */
  id: string;
  kind: AudioLayerKind;
  label: string;
  /** 0..1 relative to the ambience master volume. */
  gain: number;
};

export type SeasonConfig = {
  id: Season;
  label: string;
  mood: string;
  palette: {
    skyTop: string;
    skyBottom: string;
    fog: string;
    ground: string;
    foliage: readonly string[];
    flowers: readonly string[];
    /** UI accent while this season is active. Must keep AA contrast on paper. */
    uiAccent: string;
  };
  lighting: {
    ambient: { color: string; intensity: number };
    sun: { color: string; intensity: number; position: readonly [number, number, number] };
    lamps: { color: string; intensity: number };
    /** Brightness of the exterior seen through windows (0..1). */
    exterior: number;
  };
  weather: {
    particles: readonly ParticleLayer[];
    /** Subtle exterior lightning. Never full-screen, never more than once per minInterval. */
    lightning: null | { minIntervalSec: number; maxIntervalSec: number; peak: number };
    /** 0..1 strength of wind moving foliage and particles. */
    wind: number;
  };
  life: {
    butterflies: number;
    birds: number;
    stream: boolean;
    flowers: boolean;
  };
  audio: readonly AudioLayer[];
  transition: { durationMs: number };
};

/** Photosensitivity guard: lightning flashes are dim, exterior-only and rare. */
export const LIGHTNING_MAX_PEAK = 0.6;
export const LIGHTNING_MIN_INTERVAL_SEC = 8;

export const SEASON_CONFIGS: Record<Season, SeasonConfig> = {
  winter: {
    id: "winter",
    label: "Winter",
    mood: "Snow at the windows, a storm far away, lamps glowing warm.",
    palette: {
      skyTop: "#1b2433",
      skyBottom: "#56647a",
      fog: "#3b4556",
      ground: "#dfe6ee",
      foliage: ["#2f4538", "#3a5244"],
      flowers: [],
      uiAccent: "#3d5a80",
    },
    lighting: {
      ambient: { color: "#9fb2cc", intensity: 0.5 },
      sun: { color: "#c9d6ea", intensity: 0.35, position: [-6, 8, -10] },
      lamps: { color: "#ffb766", intensity: 2.2 },
      exterior: 0.35,
    },
    weather: {
      particles: [
        { kind: "snow", count: 1400, speed: 0.6, drift: 0.5, size: 0.06, colors: ["#ffffff", "#e8f0ff"] },
        { kind: "rain", count: 500, speed: 7, drift: 0.8, size: 0.02, colors: ["#b8c7dc"] },
      ],
      lightning: { minIntervalSec: 14, maxIntervalSec: 40, peak: 0.5 },
      wind: 0.55,
    },
    life: { butterflies: 0, birds: 0, stream: false, flowers: false },
    audio: [
      { id: "rain", kind: "rain", label: "Gentle rain", gain: 0.55 },
      { id: "wind", kind: "wind", label: "Soft wind", gain: 0.45 },
      { id: "thunder", kind: "thunder", label: "Distant thunder", gain: 0.35 },
    ],
    transition: { durationMs: 15000 },
  },
  spring: {
    id: "spring",
    label: "Spring",
    mood: "Blossom, birdsong and a small stream running past the garden door.",
    palette: {
      skyTop: "#8fc3e8",
      skyBottom: "#e9f4f6",
      fog: "#cfe3e3",
      ground: "#7fae62",
      foliage: ["#6fa85a", "#8cc26c", "#4f8a45"],
      flowers: ["#f4b6c8", "#fff0a8", "#c9b6f2", "#ffffff"],
      uiAccent: "#3f6b3a",
    },
    lighting: {
      ambient: { color: "#eaf3ff", intensity: 0.6 },
      sun: { color: "#fff3d6", intensity: 1.3, position: [8, 10, -6] },
      lamps: { color: "#ffd9a0", intensity: 0.8 },
      exterior: 0.85,
    },
    weather: {
      particles: [
        { kind: "petals", count: 220, speed: 0.35, drift: 0.9, size: 0.07, colors: ["#f7c4d2", "#ffffff"] },
        { kind: "pollen", count: 260, speed: 0.05, drift: 0.3, size: 0.025, colors: ["#fff6c8"] },
      ],
      lightning: null,
      wind: 0.3,
    },
    life: { butterflies: 6, birds: 4, stream: true, flowers: true },
    audio: [
      { id: "birds", kind: "birds", label: "Birdsong", gain: 0.5 },
      { id: "water", kind: "water", label: "Garden stream", gain: 0.45 },
      { id: "breeze", kind: "wind", label: "Gentle breeze", gain: 0.25 },
    ],
    transition: { durationMs: 14000 },
  },
  summer: {
    id: "summer",
    label: "Summer",
    mood: "Golden late-afternoon light, leaves moving, a long warm evening.",
    palette: {
      skyTop: "#f0b46a",
      skyBottom: "#fde7bf",
      fog: "#f3d8a8",
      ground: "#5f8f3e",
      foliage: ["#3f7a34", "#5a9442", "#2f6229"],
      flowers: ["#ffd25e", "#ff9f6e", "#ffffff"],
      uiAccent: "#8a5a1c",
    },
    lighting: {
      ambient: { color: "#ffe8c4", intensity: 0.55 },
      sun: { color: "#ffc77a", intensity: 1.7, position: [10, 5, -4] },
      lamps: { color: "#ffd59a", intensity: 0.5 },
      exterior: 1,
    },
    weather: {
      particles: [
        { kind: "pollen", count: 300, speed: 0.04, drift: 0.25, size: 0.03, colors: ["#fff2b0"] },
        { kind: "fireflies", count: 60, speed: 0, drift: 0.4, size: 0.05, colors: ["#e9ff8a"] },
      ],
      lightning: null,
      wind: 0.35,
    },
    life: { butterflies: 3, birds: 2, stream: true, flowers: true },
    audio: [
      { id: "garden", kind: "garden", label: "Garden ambience", gain: 0.45 },
      { id: "wind", kind: "wind", label: "Warm wind", gain: 0.3 },
      { id: "crickets", kind: "crickets", label: "Evening crickets", gain: 0.3 },
    ],
    transition: { durationMs: 16000 },
  },
  autumn: {
    id: "autumn",
    label: "Autumn",
    mood: "Amber leaves drifting down, soft rain, and a reading lamp left on.",
    palette: {
      skyTop: "#6f6a73",
      skyBottom: "#c9b39a",
      fog: "#9c8c7d",
      ground: "#7a5a32",
      foliage: ["#c8641f", "#e0922f", "#a84a1c", "#d8b04a"],
      flowers: [],
      uiAccent: "#9a4a14",
    },
    lighting: {
      ambient: { color: "#f2d3b0", intensity: 0.45 },
      sun: { color: "#ffb36b", intensity: 0.8, position: [7, 6, -8] },
      lamps: { color: "#ffb35c", intensity: 1.6 },
      exterior: 0.6,
    },
    weather: {
      particles: [
        { kind: "leaves", count: 320, speed: 0.55, drift: 1.1, size: 0.12, colors: ["#c8641f", "#e0922f", "#a84a1c", "#d8b04a"] },
        { kind: "rain", count: 380, speed: 6, drift: 0.5, size: 0.018, colors: ["#c4c0bb"] },
      ],
      lightning: null,
      wind: 0.5,
    },
    life: { butterflies: 0, birds: 1, stream: false, flowers: false },
    audio: [
      { id: "rain", kind: "rain", label: "Light rain", gain: 0.45 },
      { id: "leaves", kind: "leaves", label: "Falling leaves", gain: 0.35 },
      { id: "wind", kind: "wind", label: "Gentle wind", gain: 0.4 },
    ],
    transition: { durationMs: 15000 },
  },
};

/** The "calm reading" environment: same room, no weather, no wildlife, quiet audio. */
export function calmVariant(c: SeasonConfig): SeasonConfig {
  return {
    ...c,
    weather: { particles: [], lightning: null, wind: 0.05 },
    life: { butterflies: 0, birds: 0, stream: c.life.stream, flowers: c.life.flowers },
    audio: c.audio.filter((l) => l.kind !== "thunder").map((l) => ({ ...l, gain: l.gain * 0.5 })),
  };
}

/** Rendering tiers: particle counts scale down on low-power devices. */
export const QUALITY_FACTORS = { high: 1, medium: 0.5, low: 0.2 } as const;
export type QualityTier = keyof typeof QUALITY_FACTORS;
