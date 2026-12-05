import type { Hemisphere, Season } from "@/domain/seasons/schedule";
import type { QualityTier } from "@/domain/seasons/config";

export type EnvironmentPrefs = {
  /** "auto" follows the calendar for the chosen hemisphere. */
  mode: "auto" | "manual";
  manualSeason: Season;
  hemisphere: Hemisphere | null;
  weather: boolean;
  animations: boolean;
  /** Calm reading environment: no weather, no wildlife, quieter audio. */
  calm: boolean;
  /** "off" shows the 2D library instead of WebGL. */
  render3d: "auto" | "on" | "off";
  quality: "auto" | QualityTier;
  /** Play the 10–20 s cross-fade when the season changes. */
  transitions: boolean;
};

export const DEFAULT_PREFS: EnvironmentPrefs = {
  mode: "auto",
  manualSeason: "autumn",
  hemisphere: null,
  weather: true,
  animations: true,
  calm: false,
  render3d: "auto",
  quality: "auto",
  transitions: true,
};

const KEY = "ll.environment.v1";

export function loadPrefs(): EnvironmentPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<EnvironmentPrefs>;
    return { ...DEFAULT_PREFS, ...parsed };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(p: EnvironmentPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage may be unavailable (private mode); preferences then last for the session */
  }
}
