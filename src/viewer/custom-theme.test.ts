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
  type CustomTheme,
} from "./custom-theme";

const LIGHT: CustomTheme = {
  bg: "#dae3e6",
  surface: "#e9eff1",
  accent: "#1d9bf0",
};

describe("custom theme derivation", () => {
  it("derives exactly the tokens the stylesheet defines", () => {
    const css = readFileSync(fileURLToPath(new URL("./shared.css.ts", import.meta.url)), "utf8");
    const block = /:host, \.themeroot, \.hoststage \{([\s\S]*?)\}/.exec(css)?.[1] ?? "";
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
    expect(contrastRatio(t["--t-cw"], t["--t-card-bg"])).toBeGreaterThanOrEqual(4.5);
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

  it("keeps panel and card foregrounds readable when bg and surface oppose", () => {
    const opposed: CustomTheme[] = [
      { bg: "#5a0f14", surface: "#fff5e6", accent: "#2e7d4f" },
      { bg: "#14261c", surface: "#f7ead1", accent: "#c9a227" },
      { bg: "#1d4a32", surface: "#e8f3e6", accent: "#d64545" },
      { bg: "#a41623", surface: "#ffffff", accent: "#1d4a32" },
      { bg: "#0f1f3d", surface: "#eaf2ff", accent: "#e0b84f" },
      { bg: "#dae3e6", surface: "#0e1626", accent: "#1d9bf0" },
    ];
    for (const palette of opposed) {
      const t = deriveCustomTokens(palette);
      expect(contrastRatio(t["--t-muted"], t["--t-input-bg"]), palette.bg).toBeGreaterThanOrEqual(
        4.5,
      );
      for (const key of ["--t-panel-bg", "--t-card-bg", "--t-input-bg"] as const) {
        expect(contrastRatio(t["--t-text"], t[key]), palette.bg + key).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(t["--t-hint"], palette.bg), palette.bg).toBeGreaterThanOrEqual(4.5);
    }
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

describe("custom theme exact values", () => {
  it("converts colors to exact oklch values", () => {
    const cases: [string, number, number, number][] = [
      ["#ff0000", 0.6279553606145516, 0.2576833077361567, 29.233885192342633],
      ["#00ff00", 0.8664396115356694, 0.2948272403370167, 142.49533888780996],
      ["#0000ff", 0.4520137183853429, 0.31321437166460114, 264.052020638055],
      ["#ff00ff", 0.7016738558717924, 0.32249096477516437, 328.36341792345144],
      ["#57a7ff", 0.7170174442517206, 0.1512495217053541, 252.5864889640979],
    ];
    for (const [hex, l, c, h] of cases) {
      const o = hexToOklch(hex);
      expect(o.l, hex).toBeCloseTo(l, 5);
      expect(o.c, hex).toBeCloseTo(c, 5);
      expect(o.h, hex).toBeCloseTo(h, 5);
    }
    expect(hexToOklch("#ffffff").l).toBeCloseTo(1, 5);
    expect(hexToOklch("#000000").l).toBeCloseTo(0, 5);
    expect(hexToOklch("#0a0a0a").l).toBeCloseTo(0.14478795444392764, 5);
    expect(hexToOklch("#0b0b0b").l).toBeCloseTo(0.149577115554618, 5);
  });

  it("converts oklch back to exact hex values", () => {
    expect(oklchToHex({ l: 0.5, c: 0.1, h: 0 })).toBe("#904961");
    expect(oklchToHex({ l: 0.5, c: 0.1, h: 359 })).toBe("#904962");
    expect(oklchToHex({ l: 0.7, c: 0.15, h: 250 })).toBe("#4ba3f7");
    expect(oklchToHex({ l: 0.072, c: 0, h: 0 })).toBe("#010101");
    expect(oklchToHex({ l: 1, c: 0, h: 0 })).toBe("#ffffff");
    expect(oklchToHex({ l: 0, c: 0, h: 0 })).toBe("#000000");
  });

  it("computes exact contrast ratios at the linearization boundary", () => {
    expect(contrastRatio("#0a0a0a", "#000000")).toBeCloseTo(1.0607053967097675, 8);
    expect(contrastRatio("#0b0b0b", "#000000")).toBeCloseTo(1.0669307152779832, 8);
    expect(contrastRatio("#57a7ff", "#07090f")).toBeCloseTo(7.939979909249869, 8);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
  });

  it("flips the scheme at the luminance threshold", () => {
    expect(customColorScheme({ bg: "#9f9f9f", surface: "#9f9f9f", accent: "#9f9f9f" })).toBe(
      "dark",
    );
    expect(customColorScheme({ bg: "#a0a0a0", surface: "#a0a0a0", accent: "#a0a0a0" })).toBe(
      "light",
    );
  });

  it("treats a surface at the luminance threshold as light", () => {
    const t = deriveCustomTokens({ bg: "#101214", surface: "#a0a0a0", accent: "#3a7bd5" });
    expect(t["--t-text"]).toBe("#110f09");
    expect(t["--t-cw"]).toBe("#432c08");
  });

  it("walks to exact contrast fixes", () => {
    expect(ensureContrast("#777777", ["#07090f"], 4.5)).toBe("#7e7e7e");
    expect(ensureContrast("#888888", ["#e9eff1"], 4.5)).toBe("#666666");
    expect(ensureContrast("#57a7ff", ["#ffffff"], 4.5)).toBe("#3d75b3");
    expect(ensureContrast("#808080", ["#000000", "#ffffff"], 7)).toBe("#737373");
  });

  it("floors the accent in both directions", () => {
    const up: CustomTheme = { bg: "#07090f", surface: "#0e1626", accent: "#123a6d" };
    expect(deriveCustomTokens(up)["--t-accent"]).toBe("#2b5388");
    const down: CustomTheme = { bg: "#808080", surface: "#909090", accent: "#6e6e6e" };
    expect(deriveCustomTokens(down)["--t-accent"]).toBe("#3d3d3d");
  });

  it("treats unparseable colors as black and trims valid ones", () => {
    expect(mix("red", "#ffffff", 50)).toBe("#808080");
    expect(mix(" #FF0000 ", "#000000", 50)).toBe("#800000");
    expect(mix("#ff0000", "#0000ff", 50)).toBe("#800080");
    expect(mix("#123456", "#abcdef", 33)).toBe("#446688");
    expect(hexToOklch("junk")).toEqual({ l: 0, c: 0, h: 0 });
  });

  it("clamps the alpha channel", () => {
    expect(alpha("#57a7ff", 0.5)).toBe("#57a7ff80");
    expect(alpha("#57a7ff", 2)).toBe("#57a7ffff");
    expect(alpha("#57a7ff", -1)).toBe("#57a7ff00");
  });

  it("validates palette shapes strictly", () => {
    expect(isValidCustomTheme({ bg: "#AABBCC", surface: "#07090F", accent: "#57a7ff" })).toBe(true);
    expect(isValidCustomTheme({ ...DEFAULT_CUSTOM_THEME, extra: "#000000" })).toBe(true);
    expect(isValidCustomTheme({ ...DEFAULT_CUSTOM_THEME, bg: "#07090" })).toBe(false);
    expect(isValidCustomTheme({ ...DEFAULT_CUSTOM_THEME, bg: "#07090ff" })).toBe(false);
    expect(isValidCustomTheme({ ...DEFAULT_CUSTOM_THEME, bg: "07090f" })).toBe(false);
    expect(isValidCustomTheme({ ...DEFAULT_CUSTOM_THEME, bg: " #07090f" })).toBe(false);
    expect(isValidCustomTheme({ ...DEFAULT_CUSTOM_THEME, bg: 123 })).toBe(false);
    expect(isValidCustomTheme([])).toBe(false);
    expect(isValidCustomTheme(42)).toBe(false);
  });

  it("rejects colors with junk around the hex digits", () => {
    expect(mix("x#ff0000", "#000000", 50)).toBe("#000000");
    expect(mix("#ff0000x", "#000000", 50)).toBe("#000000");
  });

  it("pads a single-digit alpha byte on the left", () => {
    expect(alpha("#57a7ff", 0.02)).toBe("#57a7ff05");
  });

  it("ramps hue the short way around the wheel in both directions", () => {
    const up: CustomTheme = { bg: "#0000ff", surface: "#ff0000", accent: "#57a7ff" };
    expect(deriveCustomTokens(up)["--t-btn2-bg"]).toBe("#ef006b");
    const down: CustomTheme = { bg: "#ff0000", surface: "#0000ff", accent: "#57a7ff" };
    expect(deriveCustomTokens(down)["--t-btn2-bg"]).toBe("#6b00fa");
  });

  it("lightens an accent that matches its background from the first step", () => {
    const t: CustomTheme = { bg: "#000000", surface: "#0e1626", accent: "#000000" };
    expect(deriveCustomTokens(t)["--t-accent"]).toBe("#555555");
  });

  it("falls back to a contrast fix when the accent ladder cannot reach the floor", () => {
    const t: CustomTheme = { bg: "#e8e8e8", surface: "#e8e8e8", accent: "#e8e8e8" };
    expect(deriveCustomTokens(t)["--t-accent"]).toBe("#8b8b8b");
  });

  it("rejects functions and boxed strings as palettes", () => {
    const fn = Object.assign(() => {}, {
      bg: "#07090f",
      surface: "#0e1626",
      accent: "#57a7ff",
    });
    expect(isValidCustomTheme(fn)).toBe(false);
    expect(
      isValidCustomTheme({ bg: new String("#07090f"), surface: "#0e1626", accent: "#57a7ff" }),
    ).toBe(false);
  });

  it("derives the exact token map for a dark low-chroma palette", () => {
    const p: CustomTheme = { bg: "#101214", surface: "#1a1d20", accent: "#3a7bd5" };
    expect(deriveCustomTokens(p)).toEqual({
      "--t-bg": "radial-gradient(1200px 700px at 50% 42%, #181a1c 0%, #101214 60%)",
      "--t-text": "#e2e9f0",
      "--t-panel-bg": "#191c1f",
      "--t-border": "#494d50",
      "--t-border-strong": "#52575b",
      "--t-toolbtn-bg": "#191b1e",
      "--t-chip-bg": "#191c1f",
      "--t-chip-text": "#e2e9f0",
      "--t-card-bg": "#1a1c1f",
      "--t-btn-bg": "#3775ca",
      "--t-btn-text": "#ffffff",
      "--t-btn2-bg": "#181b1e",
      "--t-btn2-border": "#4c5054",
      "--t-accent": "#3a7bd5",
      "--t-accent-bg": "#3775ca",
      "--t-accent-fade": "#3a7bd566",
      "--t-accent-clear": "#3a7bd500",
      "--t-accent-text": "#63a5ff",
      "--t-muted": "#8f949a",
      "--t-badge-bg": "rgba(0,0,0,.55)",
      "--t-badge-text": "#fff",
      "--t-faint": "#84888d",
      "--t-chip-btn": "#80858a",
      "--t-dot-off": "#62676b",
      "--t-dot-dead": "#4f5357",
      "--t-input-bg": "#181b1e",
      "--t-node-bg": "#1a1d20",
      "--t-node-border": "#3a7bd5",
      "--t-node-icon": "#63a5ff",
      "--t-cw": "#c9a35f",
      "--t-slash": "#6c7175",
      "--t-brand": "#21456c",
      "--t-hint": "#7c7e81",
      "--t-shadow": "#010204ab",
      "--t-shadow-sm": "#01020499",
      "--t-label-shadow": "#ffffff8c",
      "--t-statusbar-bg": "transparent",
      "--t-on-accent": "#ffffff",
      "--t-avatar-fallback": "#7d94b8",
      "--t-avatar-bg": "#22345a",
    });
  });

  it("derives the exact token map for a light high-chroma palette", () => {
    const p: CustomTheme = { bg: "#ffd9a0", surface: "#ffe7c4", accent: "#ff5722" };
    expect(deriveCustomTokens(p)).toEqual({
      "--t-bg": "radial-gradient(1200px 700px at 50% 42%, #ffe5ab 0%, #ffd9a0 60%)",
      "--t-text": "#170d02",
      "--t-panel-bg": "#ffe6c2",
      "--t-border": "#aa9980",
      "--t-border-strong": "#ad997d",
      "--t-toolbtn-bg": "#ffe5bf",
      "--t-chip-bg": "#ffe5c0",
      "--t-chip-text": "#170d02",
      "--t-card-bg": "#ffe6c2",
      "--t-btn-bg": "#cf410e",
      "--t-btn-text": "#ffffff",
      "--t-btn2-bg": "#ffe4bd",
      "--t-btn2-border": "#ae9b80",
      "--t-accent": "#f44c11",
      "--t-accent-bg": "#cf410e",
      "--t-accent-fade": "#f44c1166",
      "--t-accent-clear": "#f44c1100",
      "--t-accent-text": "#ac0000",
      "--t-muted": "#655640",
      "--t-badge-bg": "rgba(0,0,0,.55)",
      "--t-badge-text": "#fff",
      "--t-faint": "#74654f",
      "--t-chip-btn": "#75654e",
      "--t-dot-off": "#99866c",
      "--t-dot-dead": "#b29d81",
      "--t-input-bg": "#ffe5bf",
      "--t-node-bg": "#ffe7c4",
      "--t-node-border": "#dc440f",
      "--t-node-icon": "#ac0000",
      "--t-cw": "#8f5e11",
      "--t-slash": "#8d7b62",
      "--t-brand": "#fc9b4d",
      "--t-hint": "#7e5d25",
      "--t-shadow": "#392b1626",
      "--t-shadow-sm": "#392b161f",
      "--t-label-shadow": "#0000008c",
      "--t-statusbar-bg": "#090200",
      "--t-on-accent": "#ffffff",
      "--t-avatar-fallback": "#7d94b8",
      "--t-avatar-bg": "#22345a",
    });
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
      for (const key of ["--t-muted", "--t-faint", "--t-chip-btn", "--t-cw"] as const) {
        expect(contrastRatio(t[key], palette.surface), key).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(t["--t-hint"], palette.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t["--t-on-accent"], t["--t-accent-bg"])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t["--t-node-icon"], t["--t-node-bg"])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t["--t-node-border"], palette.bg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(t["--t-border"], palette.bg)).toBeGreaterThanOrEqual(2);
      expect(contrastRatio(t["--t-border-strong"], palette.bg)).toBeGreaterThanOrEqual(2);
      expect(contrastRatio(t["--t-slash"], palette.surface)).toBeGreaterThanOrEqual(3);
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

describe("contrast boundaries", () => {
  it("contrastRatio of identical colors is 1 and black/white is 21", () => {
    expect(contrastRatio("#808080", "#808080")).toBeCloseTo(1, 5);
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 1);
  });
  it("ensureContrast returns the color unchanged when it already meets the target", () => {
    expect(ensureContrast("#000000", ["#ffffff"], 4.5)).toBe("#000000");
    expect(ensureContrast("#ffffff", ["#000000"], 4.5)).toBe("#ffffff");
  });
  it("ensureContrast moves a failing color until it meets the target", () => {
    const fixed = ensureContrast("#777777", ["#888888"], 4.5);
    expect(fixed).not.toBe("#777777");
    expect(contrastRatio(fixed, "#888888")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("exact target", () => {
  it("returns the color unchanged when contrast equals the target exactly", () => {
    const target = contrastRatio("#777777", "#ffffff");
    expect(ensureContrast("#777777", ["#ffffff"], target)).toBe("#777777");
  });
  it("lightens toward white on a dark background", () => {
    const fixed = ensureContrast("#333333", ["#222222"], 4.5);
    expect(fixed).toBe("#8f8f8f");
    expect(contrastRatio(fixed, "#222222")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("ensureContrast candidate directions", () => {
  it("darkens toward black on a light background", () => {
    const fixed = ensureContrast("#cccccc", ["#dddddd"], 4.5);
    expect(contrastRatio(fixed, "#dddddd")).toBeGreaterThanOrEqual(4.5);
  });
  it("returns the first candidate whose score equals the target exactly", () => {
    const cand = mix("#333333", "#ffffff", 5);
    const target = contrastRatio(cand, "#222222");
    expect(ensureContrast("#333333", ["#222222"], target)).toBe(cand);
  });
});
