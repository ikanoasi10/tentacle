export interface CustomTheme {
  bg: string;
  surface: string;
  text: string;
  accent: string;
}

export const DEFAULT_CUSTOM_THEME: CustomTheme = {
  bg: "#07090f",
  surface: "#0e1626",
  text: "#e6edf3",
  accent: "#57a7ff",
};

type Rgb = { r: number; g: number; b: number };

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

export function onAccentFor(accent: string): string {
  return luminance(accent) > 0.55 ? "#101418" : "#ffffff";
}

export function customColorScheme(c: CustomTheme): string {
  return luminance(c.bg) < 0.35 ? "dark" : "light";
}

export function isValidCustomTheme(v: unknown): v is CustomTheme {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  return (["bg", "surface", "text", "accent"] as const).every(
    (k) => typeof c[k] === "string" && /^#[0-9a-f]{6}$/i.test(c[k] as string),
  );
}

export function deriveCustomTokens(c: CustomTheme): Record<string, string> {
  const dark = customColorScheme(c) === "dark";
  const onAccent = onAccentFor(c.accent);
  return {
    "--t-bg": `radial-gradient(1200px 700px at 50% 42%, ${mix(c.bg, "#ffffff", 6)} 0%, ${c.bg} 60%)`,
    "--t-text": c.text,
    "--t-panel-bg": alpha(c.surface, 0.94),
    "--t-border": mix(c.bg, c.text, 16),
    "--t-border-strong": mix(c.bg, c.text, 32),
    "--t-toolbtn-bg": alpha(c.surface, 0.7),
    "--t-chip-bg": alpha(c.surface, 0.8),
    "--t-chip-text": c.text,
    "--t-card-bg": alpha(c.surface, 0.95),
    "--t-btn-bg": c.accent,
    "--t-btn-text": onAccent,
    "--t-btn2-bg": mix(c.surface, c.bg, 40),
    "--t-btn2-border": mix(c.bg, c.text, 24),
    "--t-accent": c.accent,
    "--t-accent-glow": alpha(c.accent, 0.24),
    "--t-accent-fade": alpha(c.accent, 0.4),
    "--t-accent-clear": alpha(c.accent, 0),
    "--t-accent-text": mix(c.accent, c.text, 40),
    "--t-muted": mix(c.bg, c.text, 55),
    "--t-faint": mix(c.bg, c.text, 45),
    "--t-chip-btn": mix(c.bg, c.text, 50),
    "--t-dot-off": mix(c.bg, c.text, 35),
    "--t-dot-dead": mix(c.bg, c.text, 25),
    "--t-input-bg": mix(c.surface, c.bg, 50),
    "--t-node-bg": c.surface,
    "--t-node-border": c.accent,
    "--t-node-icon": c.accent,
    "--t-cw": dark ? "#c9a35f" : "#a86e14",
    "--t-slash": mix(c.bg, c.text, 40),
    "--t-brand": mix(c.bg, c.accent, 50),
    "--t-hint": mix(c.bg, c.text, 48),
    "--t-shadow": dark ? "#000000aa" : "#00000026",
    "--t-shadow-sm": dark ? "#00000099" : "#0000001f",
    "--t-label-shadow": dark ? "#000000" : "#ffffffcc",
    "--t-on-accent": onAccent,
    "--t-avatar-fallback": mix(c.bg, c.text, 45),
  };
}
