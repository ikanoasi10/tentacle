import { t } from "../../core/i18n";
import { isFollowFeed, onRelays, type Settings } from "../settings";
import { keepScreenAwake } from "../wake-lock";

interface EmptyState {
  root: ShadowRoot;
  stage: HTMLElement | null;
  settings: Settings;
  eggOn: boolean;
  hosted: boolean;
  relayPopOpen: boolean;
  totalCount: number;
  showLogin: boolean;
  relaysFixed: boolean;
}

interface EmptyDeps {
  state: () => EmptyState;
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
    const state = this.deps.state();
    const wanted = onRelays(state.settings).length > 0 || state.hosted;
    if (wanted && !this.stopWakeLock) this.stopWakeLock = keepScreenAwake();
    if (!wanted && this.stopWakeLock) this.stop();
  }

  update() {
    this.syncWakeLock();
    const state = this.deps.state();
    const { root, settings, eggOn } = state;
    const el = (this.el ??= root.querySelector(".empty") as HTMLElement | null);
    if (!el) return;
    el.classList.toggle("hidden", state.totalCount > 0);
    state.stage?.classList.toggle("egg", eggOn);
    const hint = (this.hint ??= el.querySelector(".hint") as HTMLElement | null);
    const hasRelays = onRelays(settings).length > 0;
    const followGuide = isFollowFeed(settings) && !settings.pubkey && state.showLogin;
    if (hint) {
      hint.hidden = eggOn ? false : (hasRelays || state.relaysFixed) && !followGuide;
      if (!eggOn && followGuide) {
        const [before, after] = t().followGuide.split("{login}");
        const link = document.createElement("button");
        link.className = "hintlink";
        link.textContent = t().loginLabel;
        const wrap = document.createElement("ui-button");
        wrap.appendChild(link);
        wrap.addEventListener("action", () => this.deps.launchLogin());
        hint.replaceChildren(before ?? "", wrap, after ?? "");
      } else if (!eggOn) hint.textContent = state.hosted ? "" : t().emptyHint;
    }
    (this.relayButton ??= root.querySelector(".toolbar .toolbtn"))?.classList.toggle(
      "attention",
      !state.hosted && !state.relayPopOpen && !hasRelays && !state.relaysFixed,
    );
  }
}
