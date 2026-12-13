import { t } from "../../core/i18n";
import { onRelays, type Settings } from "../settings";
import { keepScreenAwake } from "../wake-lock";

interface EmptyDeps {
  root: () => ShadowRoot;
  stage: () => HTMLElement | null;
  settings: () => Settings;
  eggOn: () => boolean;
  emptyHint: () => boolean;
  relayListOnly: () => boolean;
  relayPopOpen: () => boolean;
  totalCount: () => number;
  launchLogin: () => void;
}

export class EmptyControl {
  private stopWakeLock: (() => void) | null = null;
  private el: HTMLElement | null = null;
  private hint: HTMLElement | null = null;
  private relayButton: Element | null = null;

  constructor(private deps: EmptyDeps) {}

  stop() {
    this.stopWakeLock?.();
    this.stopWakeLock = null;
    this.el = null;
    this.hint = null;
    this.relayButton = null;
  }

  syncWakeLock() {
    const wanted = onRelays(this.deps.settings()).length > 0 || this.deps.relayListOnly();
    if (wanted && !this.stopWakeLock) this.stopWakeLock = keepScreenAwake();
    if (!wanted && this.stopWakeLock) this.stop();
  }

  update() {
    this.syncWakeLock();
    const root = this.deps.root();
    const settings = this.deps.settings();
    const eggOn = this.deps.eggOn();
    const el = (this.el ??= root.querySelector(".empty") as HTMLElement | null);
    if (!el) return;
    el.classList.toggle("hidden", this.deps.totalCount() > 0);
    this.deps.stage()?.classList.toggle("egg", eggOn);
    const hint = (this.hint ??= el.querySelector(".hint") as HTMLElement | null);
    const hasRelays = onRelays(settings).length > 0;
    const followNoKey = settings.feed === "follow" && !settings.pubkey;
    if (hint) {
      hint.hidden = eggOn ? false : hasRelays && !followNoKey;
      if (!eggOn && followNoKey) {
        const [before, after] = t().followGuide.split("{login}");
        const link = document.createElement("button");
        link.className = "hintlink";
        link.textContent = t().loginLabel;
        const wrap = document.createElement("ui-button");
        wrap.appendChild(link);
        wrap.addEventListener("action", () => this.deps.launchLogin());
        hint.replaceChildren(before ?? "", wrap, after ?? "");
      } else if (!eggOn) hint.textContent = this.deps.emptyHint() ? t().emptyHint : "";
    }
    (this.relayButton ??= root.querySelector(".toolbar .toolbtn"))?.classList.toggle(
      "attention",
      !this.deps.relayListOnly() && !this.deps.relayPopOpen() && !hasRelays,
    );
  }
}
