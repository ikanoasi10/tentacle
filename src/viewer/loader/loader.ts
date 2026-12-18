import { BOOT_MAX_MS } from "../../constants";
import { t } from "../../core/i18n";
import { cancelTimeout, scheduleTimeout } from "../../core/schedule";

export class LoaderControl {
  private timers = new Map<string, number>();
  private loader: HTMLElement | null = null;
  private status: HTMLElement | null = null;

  constructor(
    private root: () => ShadowRoot,
    private onAutoHide?: (source: string) => void,
  ) {}

  setBusy(busy: boolean, source = "import") {
    if (busy) {
      if (!this.timers.has(source)) {
        this.timers.set(
          source,
          scheduleTimeout(() => {
            this.timers.delete(source);
            this.render();
            this.onAutoHide?.(source);
          }, BOOT_MAX_MS),
        );
      }
    } else {
      cancelTimeout(this.timers.get(source));
      this.timers.delete(source);
    }
    this.render();
  }

  private render() {
    const busy = this.timers.size > 0;
    const loader = (this.loader ??= this.root().querySelector<HTMLElement>(".loader"));
    if (loader) loader.hidden = !busy;
    const status = (this.status ??= this.root().querySelector<HTMLElement>(".loaderstatus"));
    const text = busy ? t().pubkeyFetching : "";
    if (status && status.textContent !== text) status.textContent = text;
  }

  stop() {
    this.timers.forEach((timer) => cancelTimeout(timer));
    this.timers.clear();
    this.render();
    this.loader = null;
    this.status = null;
  }
}
