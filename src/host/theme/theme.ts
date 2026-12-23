import { t } from "../../core/i18n";
import { syncToolButtonLabel } from "../../ui/tooltip.view";
import { DEFAULT_CUSTOM_THEME } from "../../viewer/custom-theme";
import type { PopoverPlacement } from "../popover.view";
import { type Settings } from "../settings";
import { syncThemeStage } from "../theme-stage";
import { createThemeControl, themeButtonIcon } from "./theme.view";

interface ThemeDeps {
  root: ShadowRoot;
  settings: Settings;
  save: () => void;
  clearing?: () => boolean;
  placement?: PopoverPlacement;
}

export class ThemeControl {
  private seg: HTMLElement | null = null;
  private customBox: HTMLElement | null = null;
  private colorInputs: {
    bg: HTMLInputElement;
    surface: HTMLInputElement;
    accent: HTMLInputElement;
  } | null = null;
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

  private stage(): HTMLElement | null {
    return this.deps.root.querySelector(".hoststage") as HTMLElement | null;
  }

  resolve() {
    const stage = this.stage();
    if (stage) syncThemeStage(stage, this.deps.settings);
    this.refresh();
  }

  private setSetting(v: string) {
    if (this.deps.clearing?.()) {
      this.refresh();
      throw new Error("tentacle-viewer: theme is not editable while clearing local data");
    }
    this.deps.settings.theme = v === "light" || v === "dark" || v === "custom" ? v : undefined;
    this.deps.save();
    this.resolve();
  }

  refresh() {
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
    const { pop, btn, seg, customBox, inputs } = createThemeControl(this.deps.placement);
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
        if (this.deps.settings.theme !== "custom")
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
      syncToolButtonLabel(btn, t().theme, open);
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
