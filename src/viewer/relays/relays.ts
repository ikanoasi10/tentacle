import { normalizeRelayUrl } from "../../core/text";
import { onRelays, type HostConfig, type Settings } from "../settings";

interface RelayDeps {
  settings: () => Settings;
  host: () => HostConfig;
  hosted?: () => boolean;
  clearing?: () => boolean;
  save: () => void;
  onAdded: (url: string, urls: string[]) => void;
  onRemoved: (url: string, urls: string[]) => void;
}

export class RelayControl {
  constructor(private deps: RelayDeps) {}

  add(raw: string, manual = false): boolean {
    if (this.deps.clearing?.())
      throw new Error("tentacle-viewer: relays are not editable while clearing local data");
    if (manual && this.deps.hosted?.())
      throw new Error("tentacle-viewer: relays are not editable in hosted mode");
    if (manual && this.deps.host().relays)
      throw new Error("tentacle-viewer: relays are fixed by the relays attribute");
    const url = normalizeRelayUrl(raw);
    if (!url || this.deps.host().relays || this.deps.hosted?.()) return false;
    const settings = this.deps.settings();
    const entry = settings.relays.find((r) => r.url === url);
    if (entry?.on) return true;
    if (entry && !manual) return false;
    if (entry) entry.on = true;
    else settings.relays.push({ url, on: true });
    this.deps.save();
    this.deps.onAdded(url, onRelays(settings));
    return true;
  }

  remove(url: string) {
    if (this.deps.clearing?.())
      throw new Error("tentacle-viewer: relays are not editable while clearing local data");
    if (this.deps.hosted?.())
      throw new Error("tentacle-viewer: relays are not editable in hosted mode");
    if (this.deps.host().relays)
      throw new Error("tentacle-viewer: relays are fixed by the relays attribute");
    const settings = this.deps.settings();
    const entry = settings.relays.find((r) => r.url === url);
    if (entry) entry.on = false;
    delete settings.positions[url];
    this.deps.save();
    this.deps.onRemoved(url, onRelays(settings));
  }
}
