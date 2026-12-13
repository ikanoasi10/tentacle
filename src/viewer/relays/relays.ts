import { normalizeRelayUrl } from "../../core/text";
import { onRelays, type HostConfig, type Settings } from "../settings";

interface RelayDeps {
  settings: () => Settings;
  host: () => HostConfig;
  save: () => void;
  onAdded: (url: string, urls: string[]) => void;
  onRemoved: (url: string, urls: string[]) => void;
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
    this.deps.onAdded(url, onRelays(settings));
  }

  remove(url: string) {
    const settings = this.deps.settings();
    const entry = settings.relays.find((r) => r.url === url);
    if (entry) entry.on = false;
    delete settings.positions[url];
    this.deps.save();
    this.deps.onRemoved(url, onRelays(settings));
  }
}
