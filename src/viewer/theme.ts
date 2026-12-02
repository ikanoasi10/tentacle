import { type Settings } from "./settings";
import { createThemeSelector } from "./theme.view";

interface ThemeDeps {
  host: HTMLElement;
  root: ShadowRoot;
  settings: Settings;
  save: () => void;
  override: string | undefined;
}

export class ThemeSelector {
  private seg: HTMLElement | null = null;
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
    const want = this.deps.override ?? this.deps.settings.theme;
    const light =
      want === "light" ||
      (want !== "dark" && window.matchMedia("(prefers-color-scheme: light)").matches);
    if (light) this.deps.host.setAttribute("data-theme", "light");
    else this.deps.host.removeAttribute("data-theme");
    this.refresh();
  }

  private setSetting(v: string) {
    this.deps.settings.theme = v === "light" || v === "dark" ? v : undefined;
    this.deps.save();
    this.resolve();
  }

  private refresh() {
    if (!this.seg) return;
    const seg = this.seg as unknown as { value?: string };
    const want = this.deps.settings.theme ?? "default";
    if (seg.value !== want) seg.value = want;
  }

  wire() {
    const bar = this.deps.root.querySelector(".toolbar");
    if (!bar) return;
    if (this.deps.override) return;
    const { pop, seg } = createThemeSelector();
    const sync = () => {
      const v = (seg as unknown as { value?: string }).value;
      if (v === "light" || v === "dark" || v === "default") this.setSetting(v);
    };
    seg.addEventListener("change", sync);
    seg.addEventListener("input", sync);
    seg.addEventListener("click", () => queueMicrotask(sync));
    bar.appendChild(pop);
    this.seg = seg;
    queueMicrotask(() => this.refresh());
  }
}
