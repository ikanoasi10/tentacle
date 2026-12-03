import type { Settings } from "./settings";
import { createFeedControl, feedButtonIcon } from "./feed.view";

interface FeedDeps {
  root: ShadowRoot;
  settings: Settings;
  save: () => void;
  onChange: () => void;
}

export class FeedControl {
  private seg: HTMLElement | null = null;
  private btn: HTMLButtonElement | null = null;
  private open = false;

  constructor(private deps: FeedDeps) {}

  private current(): string {
    return this.deps.settings.feed === "follow" ? "follow" : "public";
  }

  private refresh() {
    if (this.btn && !this.open) this.btn.replaceChildren(feedButtonIcon(this.current()));
    if (!this.seg) return;
    const seg = this.seg as unknown as { value?: string };
    if (seg.value !== this.current()) seg.value = this.current();
  }

  private setSetting(v: string) {
    const changed = v !== this.current();
    this.deps.settings.feed = v === "follow" ? "follow" : undefined;
    this.deps.save();
    this.refresh();
    if (changed) this.deps.onChange();
  }

  wire() {
    const bar = this.deps.root.querySelector(".feedbar");
    if (!bar) return;
    const { pop, btn, seg } = createFeedControl();
    this.btn = btn;
    const sync = () => {
      const v = (seg as unknown as { value?: string }).value;
      if (v === "public" || v === "follow") this.setSetting(v);
    };
    pop.addEventListener("openchange", (e) => {
      this.open = (e as CustomEvent).detail.value as boolean;
      if (this.open) btn.textContent = "×";
      else this.refresh();
    });
    seg.addEventListener("change", sync);
    seg.addEventListener("input", sync);
    seg.addEventListener("click", () => queueMicrotask(sync));
    bar.appendChild(pop);
    this.seg = seg;
    queueMicrotask(() => this.refresh());
  }
}
