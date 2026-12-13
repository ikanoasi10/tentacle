import { normalizeRelayUrl } from "../../core/text";
import { onRelays, type HostConfig, type Settings } from "../settings";

interface RelayDeps {
  settings: () => Settings;
  host: () => HostConfig;
  save: () => void;
  renderChips: () => void;
  mountNode: (url: string) => void;
  removeNode: (url: string) => void;
  ownRelaysChanged: () => void;
  setPoolRelays: (urls: string[]) => void;
  aggregatorRemoveRelay: (url: string) => void;
  cardRemoveRelay: (url: string) => void;
  updateEmpty: () => void;
}

export class RelayControl {
  constructor(private deps: RelayDeps) {}

  add(raw: string, manual = false) {
    const url = normalizeRelayUrl(raw);
    if (!url) return;
    const host = this.deps.host();
    if (manual && host.addedRelays) host.addedRelays = host.addedRelays.filter((u) => u !== url);
    const settings = this.deps.settings();
    const entry = settings.relays.find((r) => r.url === url);
    if (entry?.on) return;
    if (entry && !manual) return;
    if (entry) entry.on = true;
    else settings.relays.push({ url, on: true });
    this.deps.save();
    this.deps.renderChips();
    this.deps.mountNode(url);
    this.deps.ownRelaysChanged();
    this.deps.setPoolRelays(onRelays(settings));
    this.deps.updateEmpty();
  }

  remove(url: string) {
    const settings = this.deps.settings();
    const entry = settings.relays.find((r) => r.url === url);
    if (entry) entry.on = false;
    delete settings.positions[url];
    this.deps.save();
    this.deps.renderChips();
    this.deps.removeNode(url);
    this.deps.setPoolRelays(onRelays(settings));
    this.deps.aggregatorRemoveRelay(url);
    this.deps.cardRemoveRelay(url);
    this.deps.updateEmpty();
  }
}
