"use client";

import { useCallback, useSyncExternalStore } from "react";

export type ReaderTheme = "paper" | "sepia" | "night";
export type ReaderFont = "publisher" | "serif" | "sans" | "dyslexic-friendly";

export type ReaderPrefs = {
  theme: ReaderTheme;
  /** 1 = 100%. */
  fontSize: number;
  lineHeight: number;
  font: ReaderFont;
  layout: "paginated" | "scrolled";
  /** PDF zoom, 1 = fit width. */
  pdfZoom: number;
};

export const DEFAULT_PREFS: ReaderPrefs = { theme: "paper", fontSize: 1, lineHeight: 1.5, font: "publisher", layout: "paginated", pdfZoom: 1 };

export const THEMES: Record<ReaderTheme, { label: string; background: string; text: string; chrome: string; chromeText: string; muted: string; line: string }> = {
  paper: { label: "Paper", background: "#fffaf0", text: "#2a1f17", chrome: "#f6eedd", chromeText: "#2a1f17", muted: "#6b5a49", line: "#e2d6bf" },
  sepia: { label: "Sepia", background: "#f1e4c8", text: "#3b2a1a", chrome: "#e7d6b3", chromeText: "#3b2a1a", muted: "#6a5236", line: "#cdb88f" },
  night: { label: "Night", background: "#1b1612", text: "#e8dcc8", chrome: "#241d17", chromeText: "#efe5d3", muted: "#b9a98f", line: "#3b3128" },
};

export const FONTS: Record<ReaderFont, { label: string; family: string | null }> = {
  publisher: { label: "Book’s own", family: null },
  serif: { label: "Literata (serif)", family: "Literata Variable, Literata, Georgia, serif" },
  sans: { label: "Inter (sans)", family: "Inter Variable, Inter, system-ui, sans-serif" },
  "dyslexic-friendly": { label: "Wide sans", family: "Verdana, Tahoma, system-ui, sans-serif" },
};

const KEY = "ll.reader.prefs.v1";
const listeners = new Set<() => void>();
let cached: { raw: string | null; value: ReaderPrefs } | null = null;

function readPrefs(): ReaderPrefs {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    /* disabled storage */
  }
  if (cached && cached.raw === raw) return cached.value;
  let value = DEFAULT_PREFS;
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<ReaderPrefs>) : {};
    value = {
      theme: parsed.theme && parsed.theme in THEMES ? parsed.theme : DEFAULT_PREFS.theme,
      fontSize: clampNum(parsed.fontSize, 0.75, 2, DEFAULT_PREFS.fontSize),
      lineHeight: clampNum(parsed.lineHeight, 1.2, 2.2, DEFAULT_PREFS.lineHeight),
      font: parsed.font && parsed.font in FONTS ? parsed.font : DEFAULT_PREFS.font,
      layout: parsed.layout === "scrolled" ? "scrolled" : "paginated",
      pdfZoom: clampNum(parsed.pdfZoom, 0.5, 3, DEFAULT_PREFS.pdfZoom),
    };
  } catch {
    /* corrupted: defaults */
  }
  cached = { raw, value };
  return value;
}

function clampNum(v: unknown, lo: number, hi: number, fallback: number) {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
};

export function useReaderPrefs(): [ReaderPrefs, (patch: Partial<ReaderPrefs>) => void] {
  const prefs = useSyncExternalStore(subscribe, readPrefs, () => DEFAULT_PREFS);
  const update = useCallback((patch: Partial<ReaderPrefs>) => {
    const next = { ...readPrefs(), ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    listeners.forEach((l) => l());
  }, []);
  return [prefs, update];
}
