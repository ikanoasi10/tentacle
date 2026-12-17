import type { EmptyGuide } from "../../viewer/viewer";
import { onRelays, type Settings } from "../settings";

interface EmptyState {
  root: ShadowRoot;
  settings: Settings;
  relayListOnly: boolean;
  relayPopOpen: boolean;
  showLogin: boolean;
}

interface EmptyDeps {
  state: () => EmptyState;
  setGuide: (guide: EmptyGuide) => void;
}

export class EmptyControl {
  private relayButton: Element | null = null;

  constructor(private deps: EmptyDeps) {}

  stop() {
    this.relayButton = null;
  }

  update() {
    const state = this.deps.state();
    const { root, settings } = state;
    const hasRelays = onRelays(settings).length > 0;
    const followGuide = settings.feed === "follow" && !settings.pubkey && state.showLogin;
    this.deps.setGuide(
      followGuide ? "login" : hasRelays ? "none" : state.relayListOnly ? "blank" : "relay",
    );
    (this.relayButton ??= root.querySelector(".toolbar .toolbtn"))?.classList.toggle(
      "attention",
      !state.relayListOnly && !state.relayPopOpen && !hasRelays,
    );
  }
}
