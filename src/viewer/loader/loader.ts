import { BOOT_MAX_MS } from "../../constants";

export class LoaderControl {
  private timer: number | undefined;
  private loader: HTMLElement | null = null;

  constructor(private root: () => ShadowRoot) {}

  setBusy(busy: boolean) {
    const loader = (this.loader ??= this.root().querySelector<HTMLElement>(".loader"));
    if (!loader) return;
    window.clearTimeout(this.timer);
    loader.hidden = !busy;
    if (busy) {
      this.timer = window.setTimeout(() => {
        loader.hidden = true;
      }, BOOT_MAX_MS);
    }
  }

  stop() {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    this.loader = null;
  }
}
