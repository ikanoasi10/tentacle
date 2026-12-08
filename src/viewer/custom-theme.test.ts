import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  alpha,
  contrastRatio,
  customColorScheme,
  DEFAULT_CUSTOM_THEME,
  deriveCustomTokens,
  ensureContrast,
  hexToOklch,
  isValidCustomTheme,
  mix,
  oklchToHex,
  onAccentFor,
  type CustomTheme,
} from "./custom-theme";

const LIGHT: CustomTheme = {
  bg: "#dae3e6",
  surface: "#e9eff1",
  accent: "#1d9bf0",
};

describe("custom theme derivation", () => {
  it("derives exactly the tokens the stylesheet defines", () => {
    const css = readFileSync(fileURLToPath(new URL("./viewer.css.ts", import.meta.url)), "utf8");
    const block = /:host \{([\s\S]*?)\}/.exec(css)?.[1] ?? "";
    const defined = new Set([...block.matchAll(/--t-[a-z0-9-]+/g)].map((m) => m[0]));
    expect(defined.size).toBeGreaterThan(30);
    expect(Object.keys(deriveCustomTokens(DEFAULT_CUSTOM_THEME)).sort()).toEqual(
      [...defined].sort(),
    );
  });

  it("mix interpolates between endpoints", () => {
    expect(mix("#000000", "#ffffff", 0)).toBe("#000000");
    expect(mix("#000000", "#ffffff", 100)).toBe("#ffffff");
    expect(mix("#000000", "#ffffff", 50)).toBe("#808080");
  });

  it("alpha appends an 8-digit hex alpha", () => {
    expect(alpha("#57a7ff", 0.4)).toBe("#57a7ff66");
    expect(alpha("#57a7ff", 0)).toBe("#57a7ff00");
    expect(alpha("#57a7ff", 1)).toBe("#57a7ffff");
  });

  it("picks on-accent text by accent luminance", () => {
    expect(onAccentFor("#57a7ff")).toBe("#101418");
    expect(onAccentFor("#1d9bf0")).toBe("#101418");
    expect(onAccentFor("#ffd400")).toBe("#101418");
  });

  it("derives a dark scheme from the default palette", () => {
    const t = deriveCustomTokens(DEFAULT_CUSTOM_THEME);
    expect(customColorScheme(DEFAULT_CUSTOM_THEME)).toBe("dark");
    expect(t["--t-accent"]).toBe("#57a7ff");
    expect(contrastRatio(t["--t-text"], DEFAULT_CUSTOM_THEME.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t["--t-text"], DEFAULT_CUSTOM_THEME.surface)).toBeGreaterThanOrEqual(4.5);
    expect(t["--t-node-bg"]).toBe("#0e1626");
    expect(t["--t-cw"]).toBe("#c9a35f");
    expect(t["--t-bg"]).toContain("#07090f");
    expect(t["--t-bg"]).toContain("radial-gradient");
  });

  it("keeps the background hue in the derived ramp", () => {
    const purple: CustomTheme = { bg: "#1a0533", surface: "#2a0a4a", accent: "#ff7847" };
    const t = deriveCustomTokens(purple);
    const bgH = hexToOklch(purple.bg).h;
    for (const key of ["--t-text", "--t-muted", "--t-border", "--t-faint"]) {
      const dh = Math.abs(hexToOklch(t[key]).h - bgH);
      expect(Math.min(dh, 360 - dh), key).toBeLessThan(20);
    }
    expect(t["--t-avatar-fallback"]).toBe("#7d94b8");
    expect(t["--t-avatar-bg"]).toBe("#22345a");
    const rt = hexToOklch(oklchToHex(hexToOklch("#57a7ff")));
    expect(Math.abs(rt.h - hexToOklch("#57a7ff").h)).toBeLessThan(2);
  });

  it("derives a light scheme from a light palette", () => {
    const t = deriveCustomTokens(LIGHT);
    expect(customColorScheme(LIGHT)).toBe("light");
    expect(contrastRatio(t["--t-cw"], LIGHT.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t["--t-cw"], LIGHT.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t["--t-accent"], LIGHT.bg)).toBeGreaterThanOrEqual(2.5);
    expect(t["--t-label-shadow"]).toBe("#0000008c");
  });

  it("floors contrast so unreadable palettes cannot dead-end the UI", () => {
    const flat: CustomTheme = { bg: "#808080", surface: "#808080", accent: "#808080" };
    const t = deriveCustomTokens(flat);
    expect(contrastRatio(t["--t-text"], flat.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t["--t-text"], t["--t-node-bg"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(t["--t-accent"], flat.bg)).toBeGreaterThanOrEqual(2.5);
    expect(contrastRatio(t["--t-accent-text"], t["--t-node-bg"])).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps accent-text readable on the stage when bg and surface oppose", () => {
    const opposed: CustomTheme = { bg: "#dae3e6", surface: "#0e1626", accent: "#1d9bf0" };
    const t = deriveCustomTokens(opposed);
    expect(contrastRatio(t["--t-accent-text"], opposed.bg)).toBeGreaterThanOrEqual(3.5);
    expect(contrastRatio(t["--t-accent-text"], opposed.surface)).toBeGreaterThanOrEqual(3.5);
  });

  it("picks the label shadow from the text side of the background", () => {
    const opposed: CustomTheme = { bg: "#dae3e6", surface: "#0e1626", accent: "#1d9bf0" };
    expect(deriveCustomTokens(opposed)["--t-label-shadow"]).toBe("#0000008c");
    expect(deriveCustomTokens(DEFAULT_CUSTOM_THEME)["--t-label-shadow"]).toBe("#ffffff8c");
  });

  it("tints the drop shadows with the background hue", () => {
    const warm: CustomTheme = { bg: "#f2e3c8", surface: "#e8d5ae", accent: "#d97b29" };
    const t = deriveCustomTokens(warm);
    expect(t["--t-shadow"].endsWith("26")).toBe(true);
    expect(t["--t-shadow"].slice(0, 7)).not.toBe("#000000");
    const dh = Math.abs(hexToOklch(t["--t-shadow"].slice(0, 7)).h - hexToOklch(warm.bg).h);
    expect(Math.min(dh, 360 - dh)).toBeLessThan(20);
    const d = deriveCustomTokens(DEFAULT_CUSTOM_THEME);
    expect(d["--t-shadow"].endsWith("ab")).toBe(true);
    expect(d["--t-shadow"].slice(0, 7)).not.toBe("#000000");
    expect(d["--t-shadow-sm"].endsWith("99")).toBe(true);
  });

  it("leaves already-readable palettes untouched", () => {
    expect(ensureContrast("#e6edf3", ["#07090f", "#0e1626"], 4.5)).toBe("#e6edf3");
    expect(ensureContrast("#57a7ff", ["#07090f"], 2.5)).toBe("#57a7ff");
  });

  it("validates stored palettes", () => {
    expect(isValidCustomTheme(DEFAULT_CUSTOM_THEME)).toBe(true);
    expect(isValidCustomTheme({ ...DEFAULT_CUSTOM_THEME, bg: "red" })).toBe(false);
    expect(isValidCustomTheme({ bg: "#07090f" })).toBe(false);
    expect(isValidCustomTheme(null)).toBe(false);
    expect(isValidCustomTheme("#07090f")).toBe(false);
  });
});

describe("custom theme auxiliary contrast", () => {
  it("keeps auxiliary text tokens at AA contrast on bg and surface", () => {
    const palettes: CustomTheme[] = [
      DEFAULT_CUSTOM_THEME,
      LIGHT,
      { bg: "#1a0533", surface: "#2a0a4a", accent: "#ff7847" },
      { bg: "#808080", surface: "#808080", accent: "#808080" },
      { bg: "#f2e3c8", surface: "#e8d5ae", accent: "#d97b29" },
      { bg: "#ffffff", surface: "#ffffff", accent: "#b486ff" },
      { bg: "#000000", surface: "#000000", accent: "#00c8ff" },
    ];
    for (const palette of palettes) {
      const t = deriveCustomTokens(palette);
      for (const key of ["--t-muted", "--t-faint", "--t-hint", "--t-chip-btn", "--t-cw"] as const) {
        expect(contrastRatio(t[key], palette.bg), key).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t[key], palette.surface), key).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(t["--t-on-accent"], t["--t-accent-bg"])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t["--t-node-icon"], t["--t-node-bg"])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t["--t-node-border"], palette.bg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(t["--t-border"], palette.bg)).toBeGreaterThanOrEqual(2);
      expect(contrastRatio(t["--t-border-strong"], palette.bg)).toBeGreaterThanOrEqual(2);
      expect(contrastRatio(t["--t-slash"], palette.bg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(t["--t-btn-text"], t["--t-btn-bg"])).toBeGreaterThanOrEqual(4.5);
      if (customColorScheme(palette) === "dark") {
        expect(t["--t-statusbar-bg"]).toBe("transparent");
      } else {
        expect(contrastRatio("#ffffff", t["--t-statusbar-bg"])).toBeGreaterThanOrEqual(4.5);
      }
      expect(t["--t-btn-bg"]).toBe(t["--t-accent-bg"]);
      expect(t["--t-btn-text"]).toBe(t["--t-on-accent"]);
    }
  });
});
