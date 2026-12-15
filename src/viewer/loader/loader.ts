import { BOOT_MAX_MS } from "../../constants";

export class LoaderControl {
  private timer: number | undefined;
  private loader: HTMLElement | null = null;
  private sources = new Set<string>();

  constructor(private root: () => ShadowRoot) {}

  setBusy(busy: boolean, source = "import") {
    if (busy) this.sources.add(source);
    else this.sources.delete(source);
    const loader = (this.loader ??= this.root().querySelector<HTMLElement>(".loader"));
    if (!loader) return;
    window.clearTimeout(this.timer);
    loader.hidden = this.sources.size === 0;
    if (this.sources.size > 0) {
      this.timer = window.setTimeout(() => {
        this.sources.clear();
        loader.hidden = true;
      }, BOOT_MAX_MS);
    }
  }

  stop() {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    this.sources.clear();
    this.loader = null;
  }
}
