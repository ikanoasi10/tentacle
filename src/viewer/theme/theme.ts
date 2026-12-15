import { type Settings } from "../settings";
import { customColorScheme, DEFAULT_CUSTOM_THEME, deriveCustomTokens } from "./custom-theme";
import { createThemeControl, themeButtonIcon } from "./theme.view";

interface ThemeDeps {
  host: HTMLElement;
  root: ShadowRoot;
  settings: Settings;
  save: () => void;
  override: () => string | undefined;
  clearing?: () => boolean;
}

export class ThemeControl {
  private bar: HTMLElement | null = null;
  private seg: HTMLElement | null = null;
  private customBox: HTMLElement | null = null;
  private colorInputs: {
    bg: HTMLInputElement;
    surface: HTMLInputElement;
    accent: HTMLInputElement;
  } | null = null;
  private appliedTokens: string[] = [];
  private mq: MediaQueryList | null = null;
  private onMqChange = () => this.resolve();

  constructor(private deps: ThemeDeps) {}

  start() {
    this.mq = window.matchMedia("(prefers-color-scheme: light)");
    this.mq.addEventListener("change", this.onMqChange);
  }

  stop() {
    this.mq?.removeEventListener("change", this.onMqChange);
  }

  resolve() {
    const want = this.deps.override() ?? this.deps.settings.theme;
    if (want === "custom") {
      this.applyCustom();
    } else {
      this.clearCustom();
      const light =
        want === "light" ||
        (want !== "dark" && window.matchMedia("(prefers-color-scheme: light)").matches);
      if (light) this.deps.host.setAttribute("data-theme", "light");
      else this.deps.host.removeAttribute("data-theme");
    }
    this.refresh();
  }

  private applyCustom() {
    const c = this.deps.settings.customTheme ?? DEFAULT_CUSTOM_THEME;
    const tokens = deriveCustomTokens(c);
    Object.entries(tokens).forEach(([k, v]) => this.deps.host.style.setProperty(k, v));
    this.deps.host.style.setProperty("color-scheme", customColorScheme(c));
    this.deps.host.removeAttribute("data-theme");
    this.appliedTokens = Object.keys(tokens);
  }

  private clearCustom() {
    if (!this.appliedTokens.length) return;
    this.appliedTokens.forEach((k) => this.deps.host.style.removeProperty(k));
    this.deps.host.style.removeProperty("color-scheme");
    this.appliedTokens = [];
  }

  private setSetting(v: string) {
    if (this.deps.clearing?.()) {
      this.refresh();
      throw new Error("tentacle-viewer: theme is not editable while clearing local data");
    }
    if (this.deps.override())
      throw new Error("tentacle-viewer: theme is fixed by the theme attribute");
    this.deps.settings.theme = v === "light" || v === "dark" || v === "custom" ? v : undefined;
    this.deps.save();
    this.resolve();
  }

  refresh() {
    if (this.bar) this.bar.hidden = !!this.deps.override();
    if (this.customBox) {
      const want = this.deps.settings.theme ?? "default";
      this.customBox.hidden = want !== "custom";
      if (this.colorInputs) {
        const c = this.deps.settings.customTheme ?? DEFAULT_CUSTOM_THEME;
        this.colorInputs.bg.value = c.bg;
        this.colorInputs.surface.value = c.surface;
        this.colorInputs.accent.value = c.accent;
      }
    }
    if (!this.seg) return;
    const seg = this.seg as unknown as { value?: string };
    const want = this.deps.settings.theme ?? "default";
    if (seg.value !== want) seg.value = want;
  }

  wire() {
    const bar = this.deps.root.querySelector(".themebar") as HTMLElement | null;
    if (!bar) return;
    this.bar = bar;
    const { pop, btn, seg, customBox, inputs } = createThemeControl();
    this.customBox = customBox;
    this.colorInputs = inputs;
    const sync = () => {
      const v = (seg as unknown as { value?: string }).value;
      if (v === "light" || v === "dark" || v === "default" || v === "custom") this.setSetting(v);
    };
    (["bg", "surface", "accent"] as const).forEach((key) => {
      inputs[key].addEventListener("input", () => {
        if (this.deps.clearing?.())
          throw new Error("tentacle-viewer: theme is not editable while clearing local data");
        if (this.deps.override() || this.deps.settings.theme !== "custom")
          throw new Error("tentacle-viewer: custom theme is not available");
        const cur = { ...(this.deps.settings.customTheme ?? DEFAULT_CUSTOM_THEME) };
        cur[key] = inputs[key].value;
        this.deps.settings.customTheme = cur;
        this.deps.save();
        this.resolve();
      });
    });
    pop.addEventListener("openchange", (e) => {
      const open = (e as CustomEvent).detail.value as boolean;
      if (open) btn.textContent = "×";
      else btn.replaceChildren(themeButtonIcon());
    });
    seg.addEventListener("change", sync);
    seg.addEventListener("input", sync);
    seg.addEventListener("click", () => queueMicrotask(sync));
    bar.appendChild(pop);
    this.seg = seg;
    this.refresh();
    queueMicrotask(() => this.refresh());
  }
}
