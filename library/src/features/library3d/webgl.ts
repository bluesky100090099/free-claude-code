import type { QualityTier } from "@/domain/seasons/config";

export function hasWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Conservative first guess; PerformanceMonitor steps down further if frames drop. */
export function guessQuality(): QualityTier {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return "low";
  const cores = nav.hardwareConcurrency ?? 4;
  const memory = nav.deviceMemory ?? 4;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  if (cores <= 4 || memory <= 2) return "low";
  if (coarse || memory <= 4 || window.innerWidth < 900) return "medium";
  return "high";
}
