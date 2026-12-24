import type { CustomTheme } from "./state";

export type { CustomTheme };

export const DEFAULT_CUSTOM_THEME: CustomTheme = {
  bg: "#07090f",
  surface: "#0e1626",
  accent: "#57a7ff",
};

type Rgb = { r: number; g: number; b: number };
type Oklch = { l: number; c: number; h: number };

function parseHex(hex: string): Rgb {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return { r: 0, g: 0, b: 0 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function toHex(c: Rgb): string {
  const h = (v: number) =>
    Math.round(Math.min(255, Math.max(0, v)))
      .toString(16)
      .padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

export function mix(a: string, b: string, pct: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  const t = pct / 100;
  return toHex({
    r: ca.r + (cb.r - ca.r) * t,
    g: ca.g + (cb.g - ca.g) * t,
    b: ca.b + (cb.b - ca.b) * t,
  });
}

export function alpha(hex: string, a: number): string {
  const aa = Math.round(Math.min(1, Math.max(0, a)) * 255)
    .toString(16)
    .padStart(2, "0");
  return `${toHex(parseHex(hex))}${aa}`;
}

function luminance(hex: string): number {
  const c = parseHex(hex);
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}

export function customColorScheme(c: CustomTheme): string {
  return luminance(c.bg) < 0.35 ? "dark" : "light";
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function minRatio(color: string, bgs: string[]): number {
  return Math.min(...bgs.map((b) => contrastRatio(color, b)));
}

export function ensureContrast(color: string, bgs: string[], target: number): string {
  if (minRatio(color, bgs) >= target) return color;
  const scored = ["#ffffff", "#000000"]
    .flatMap((toward) => Array.from({ length: 20 }, (_, i) => mix(color, toward, (i + 1) * 5)))
    .map((cand) => ({ cand, score: minRatio(cand, bgs) }));
  const hit = scored.find((s) => s.score >= target);
  if (hit) return hit.cand;
  return scored.reduce((best, s) => (s.score > best.score ? s : best), {
    cand: color,
    score: minRatio(color, bgs),
  }).cand;
}

export function hexToOklch(hex: string): Oklch {
  const { r, g, b } = parseHex(hex);
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const R = lin(r);
  const G = lin(g);
  const B = lin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const Bv = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const hRaw = (Math.atan2(Bv, A) * 180) / Math.PI;
  const h = hRaw < 0 ? hRaw + 360 : hRaw;
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.sqrt(A * A + Bv * Bv),
    h,
  };
}

export function oklchToHex(o: Oklch): string {
  const hRad = (o.h * Math.PI) / 180;
  const a = o.c * Math.cos(hRad);
  const b = o.c * Math.sin(hRad);
  const l = (o.l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (o.l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (o.l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const enc = (v: number) => {
    const cl = Math.min(1, Math.max(0, v));
    return Math.round(255 * (cl <= 0.0031308 ? 12.92 * cl : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055))
      .toString(16)
      .padStart(2, "0");
  };
  return `#${enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)}${enc(
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
  )}${enc(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)}`;
}

function ramp(a: Oklch, b: Oklch, t: number): Oklch {
  const dhRaw = b.h - a.h;
  const dh = dhRaw > 180 ? dhRaw - 360 : dhRaw < -180 ? dhRaw + 360 : dhRaw;
  return {
    l: a.l + (b.l - a.l) * t,
    c: a.c + (b.c - a.c) * t,
    h: (a.h + dh * t + 360) % 360,
  };
}

function accentWithFloor(accentHex: string, bgHex: string): string {
  if (contrastRatio(accentHex, bgHex) >= 2.5) return accentHex;
  const o = hexToOklch(accentHex);
  const dir = o.l >= hexToOklch(bgHex).l ? 1 : -1;
  const hit = Array.from({ length: 16 }, (_, i) => {
    const l = Math.min(0.97, Math.max(0.03, o.l + dir * (i + 1) * 0.03));
    return oklchToHex({ ...o, l });
  }).find((cand) => contrastRatio(cand, bgHex) >= 2.5);
  return hit ?? ensureContrast(accentHex, [bgHex], 2.5);
}

export function isValidCustomTheme(v: unknown): v is CustomTheme {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  return (["bg", "surface", "accent"] as const).every(
    (k) => typeof c[k] === "string" && /^#[0-9a-f]{6}$/i.test(c[k] as string),
  );
}

export function deriveCustomTokens(c: CustomTheme): Record<string, string> {
  const dark = customColorScheme(c) === "dark";
  const surfaceDark = luminance(c.surface) < 0.35;
  const bgO = hexToOklch(c.bg);
  const sfO = hexToOklch(c.surface);
  const accent = accentWithFloor(c.accent, c.bg);
  const accentO = hexToOklch(accent);
  const panelBg = mix(c.bg, c.surface, 94);
  const cardBg = mix(c.bg, c.surface, 95);
  const chipBg = mix(c.bg, c.surface, 88);
  const toolbtnBg = mix(c.bg, c.surface, 85);
  const inputBg = oklchToHex(ramp(sfO, bgO, 0.15));
  const btn2Bg = oklchToHex(ramp(sfO, bgO, 0.2));
  // allow-comment
  // Card and panel foregrounds follow the surface, not the background, so an
  // opposed pair cannot strand them at a mid gray.
  const text = ensureContrast(
    oklchToHex({
      l: surfaceDark ? 0.93 : 0.17,
      c: Math.min(Math.max(sfO.c, 0.012), 0.03),
      h: sfO.h,
    }),
    [panelBg, cardBg, chipBg, toolbtnBg, inputBg, btn2Bg],
    4.5,
  );
  const shadow = oklchToHex({
    l: dark ? 0.08 : 0.3,
    c: Math.min(Math.max(bgO.c, 0.012), 0.04),
    h: bgO.h,
  });
  const textO = hexToOklch(text);
  const rampHex = (t: number) => oklchToHex(ramp(sfO, textO, t));
  const hint = ensureContrast(
    oklchToHex(ramp(bgO, { l: dark ? 0.93 : 0.17, c: bgO.c, h: bgO.h }, 0.55)),
    [c.bg],
    4.5,
  );
  const accentText = ensureContrast(
    oklchToHex({
      l: dark ? Math.max(accentO.l, 0.72) : Math.min(accentO.l, 0.45),
      c: accentO.c,
      h: accentO.h,
    }),
    [c.bg, c.surface],
    4.5,
  );
  return {
    "--t-bg": `radial-gradient(1200px 700px at 50% 42%, ${oklchToHex({ ...bgO, l: Math.min(1, bgO.l + 0.069) })} 0%, ${c.bg} 60%)`,
    "--t-text": text,
    "--t-panel-bg": panelBg,
    "--t-border": ensureContrast(rampHex(0.16), [c.bg, panelBg, inputBg], 2),
    "--t-border-strong": ensureContrast(rampHex(0.32), [c.bg, cardBg], 2),
    "--t-toolbtn-bg": toolbtnBg,
    "--t-chip-bg": chipBg,
    "--t-chip-text": text,
    "--t-card-bg": cardBg,
    "--t-btn-bg": ensureContrast(accent, ["#ffffff"], 4.5),
    "--t-btn-text": "#ffffff",
    "--t-btn2-bg": btn2Bg,
    "--t-btn2-border": ensureContrast(rampHex(0.24), [panelBg, btn2Bg], 2),
    "--t-accent": accent,
    "--t-accent-bg": ensureContrast(accent, ["#ffffff"], 4.5),
    "--t-accent-fade": alpha(accent, 0.4),
    "--t-accent-clear": alpha(accent, 0),
    "--t-accent-text": accentText,
    "--t-muted": ensureContrast(rampHex(0.62), [panelBg, cardBg, chipBg, inputBg], 4.5),
    "--t-badge-bg": "rgba(0,0,0,.55)",
    "--t-badge-text": "#fff",
    "--t-faint": ensureContrast(rampHex(0.5), [cardBg, panelBg], 4.5),
    "--t-chip-btn": ensureContrast(rampHex(0.55), [chipBg], 4.5),
    "--t-dot-off": rampHex(0.4),
    "--t-dot-dead": rampHex(0.3),
    "--t-input-bg": inputBg,
    "--t-node-bg": c.surface,
    "--t-node-border": ensureContrast(accent, [c.bg, c.surface], 3),
    "--t-node-icon": accentText,
    "--t-cw": ensureContrast(surfaceDark ? "#c9a35f" : "#a86e14", [cardBg], 4.5),
    "--t-slash": ensureContrast(rampHex(0.45), [c.surface], 3),
    "--t-brand": oklchToHex(ramp(bgO, accentO, 0.5)),
    "--t-hint": hint,
    "--t-shadow": alpha(shadow, dark ? 0.67 : 0.15),
    "--t-shadow-sm": alpha(shadow, dark ? 0.6 : 0.12),
    "--t-label-shadow": luminance(accentText) < luminance(c.bg) ? "#0000008c" : "#ffffff8c",
    "--t-statusbar-bg": dark
      ? "transparent"
      : oklchToHex({ l: 0.1, c: Math.min(Math.max(bgO.c, 0.012), 0.04), h: bgO.h }),
    "--t-on-accent": "#ffffff",
    "--t-avatar-fallback": "#7d94b8",
    "--t-avatar-bg": "#22345a",
  };
}
