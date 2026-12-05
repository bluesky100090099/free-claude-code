import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SEASON_CONFIGS } from "@/domain/seasons/config";

function lum(hex: string) {
  const c = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  const f = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function contrast(a: string, b: string) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const token = (name: string) => {
  const m = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!m) throw new Error(`token ${name} not found`);
  return m[1];
};

describe("design token contrast (WCAG AA, 4.5:1 for body text)", () => {
  const pairs: [string, string][] = [
    ["ink", "paper"],
    ["ink-soft", "paper"],
    ["muted", "paper"],
    ["muted", "paper-raised"],
    ["muted", "parchment"],
    ["brass", "paper"],
    ["brass-ink", "brass"],
    ["moss", "paper"],
    ["danger", "paper"],
    ["paper", "walnut"],
    ["brass-bright", "walnut"],
  ];
  for (const [fg, bg] of pairs) {
    it(`${fg} on ${bg}`, () => {
      expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("season UI accents are readable on paper", () => {
    for (const c of Object.values(SEASON_CONFIGS)) {
      expect(contrast(c.palette.uiAccent, token("paper"))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
