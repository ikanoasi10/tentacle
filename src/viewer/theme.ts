import { type Settings } from "./settings";

interface ThemeDeps {
  host: HTMLElement;
  root: ShadowRoot;
  settings: Settings;
  save: () => void;
  override: string | undefined;
}

export class ThemeControl {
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
    const pop = document.createElement("ui-popover");
    const trigger = document.createElement("ui-popover-trigger");
    const btn = document.createElement("button");
    btn.className = "toolbtn themebtn";
    btn.title = "テーマ";
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "17");
    svg.setAttribute("height", "17");
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "8");
    circle.setAttribute("fill", "none");
    circle.setAttribute("stroke", "currentColor");
    circle.setAttribute("stroke-width", "1.6");
    const half = document.createElementNS(ns, "path");
    half.setAttribute("d", "M12 4a8 8 0 0 1 0 16z");
    half.setAttribute("fill", "currentColor");
    svg.appendChild(circle);
    svg.appendChild(half);
    btn.appendChild(svg);
    trigger.appendChild(btn);
    const content = document.createElement("ui-popover-content");
    content.className = "themepanel";
    content.setAttribute("side", "bottom");
    content.setAttribute("align", "end");
    content.setAttribute("side-offset", "8");
    content.setAttribute("container", ".portal-anchor");
    const seg = document.createElement("ui-segmented-control");
    const makeIcon = (d: string) => {
      const el = document.createElementNS(ns, "svg");
      el.setAttribute("viewBox", "0 0 24 24");
      el.setAttribute("width", "15");
      el.setAttribute("height", "15");
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "1.8");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      el.appendChild(path);
      return el;
    };
    for (const [value, label, d] of [
      [
        "light",
        "ライト",
        "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M12 2.5v2.2 M12 19.3v2.2 M4.6 4.6l1.6 1.6 M17.8 17.8l1.6 1.6 M2.5 12h2.2 M19.3 12h2.2 M4.6 19.4l1.6-1.6 M17.8 6.2l1.6-1.6",
      ],
      ["dark", "ダーク", "M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"],
      ["default", "デフォルト", "M3.5 5h17v11h-17z M9.5 20.5h5 M12 16v4.5"],
    ] as const) {
      const item = document.createElement("ui-segmented-control-item");
      item.setAttribute("value", value);
      item.setAttribute("aria-label", label);
      item.title = label;
      item.appendChild(makeIcon(d));
      seg.appendChild(item);
    }
    const sync = () => {
      const v = (seg as unknown as { value?: string }).value;
      if (v === "light" || v === "dark" || v === "default") this.setSetting(v);
    };
    seg.addEventListener("change", sync);
    seg.addEventListener("input", sync);
    seg.addEventListener("click", () => queueMicrotask(sync));
    content.appendChild(seg);
    pop.appendChild(trigger);
    pop.appendChild(content);
    bar.appendChild(pop);
    this.seg = seg as unknown as HTMLElement;
    queueMicrotask(() => this.refresh());
  }
}
