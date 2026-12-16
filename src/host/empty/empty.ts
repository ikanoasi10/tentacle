import { t } from "../../core/i18n";
import { onRelays, type Settings } from "../settings";

interface EmptyState {
  root: ShadowRoot;
  settings: Settings;
  eggOn: boolean;
  relayListOnly: boolean;
  relayPopOpen: boolean;
  totalCount: number;
  showLogin: boolean;
}

interface EmptyDeps {
  state: () => EmptyState;
  launchLogin: () => void;
}

export class EmptyControl {
  private el: HTMLElement | null = null;
  private hint: HTMLElement | null = null;
  private relayButton: Element | null = null;

  constructor(private deps: EmptyDeps) {}

  stop() {
    this.el = null;
    this.hint = null;
    this.relayButton = null;
  }

  update() {
    const state = this.deps.state();
    const { root, settings, eggOn } = state;
    const el = (this.el ??= root.querySelector(".empty") as HTMLElement | null);
    if (!el) return;
    el.classList.toggle("hidden", state.totalCount > 0);
    const hint = (this.hint ??= el.querySelector(".hint") as HTMLElement | null);
    const hasRelays = onRelays(settings).length > 0;
    const followGuide = settings.feed === "follow" && !settings.pubkey && state.showLogin;
    if (hint) {
      hint.hidden = eggOn ? false : hasRelays && !followGuide;
      if (!eggOn && followGuide) {
        const [before, after] = t().followGuide.split("{login}");
        const link = document.createElement("button");
        link.className = "hintlink";
        link.textContent = t().loginLabel;
        const wrap = document.createElement("ui-button");
        wrap.appendChild(link);
        wrap.addEventListener("action", () => this.deps.launchLogin());
        hint.replaceChildren(before ?? "", wrap, after ?? "");
      } else if (!eggOn) hint.textContent = state.relayListOnly ? "" : t().emptyHint;
    }
    (this.relayButton ??= root.querySelector(".toolbar .toolbtn"))?.classList.toggle(
      "attention",
      !state.relayListOnly && !state.relayPopOpen && !hasRelays,
    );
  }
}
