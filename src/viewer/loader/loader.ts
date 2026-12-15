import { BOOT_MAX_MS } from "../../constants";

export class LoaderControl {
  private timers = new Map<string, number>();
  private loader: HTMLElement | null = null;

  constructor(private root: () => ShadowRoot) {}

  setBusy(busy: boolean, source = "import") {
    if (busy) {
      if (!this.timers.has(source)) {
        this.timers.set(
          source,
          window.setTimeout(() => {
            this.timers.delete(source);
            this.render();
          }, BOOT_MAX_MS),
        );
      }
    } else {
      window.clearTimeout(this.timers.get(source));
      this.timers.delete(source);
    }
    this.render();
  }

  private render() {
    const loader = (this.loader ??= this.root().querySelector<HTMLElement>(".loader"));
    if (loader) loader.hidden = this.timers.size === 0;
  }

  stop() {
    this.timers.forEach((timer) => window.clearTimeout(timer));
    this.timers.clear();
    this.loader = null;
  }
}
