import { normalizeRelayUrl } from "../../core/text";
import { onRelays, type Settings } from "../settings";

interface RelayDeps {
  settings: () => Settings;
  clearing?: () => boolean;
  save: () => void;
  onChanged: (urls: string[]) => void;
}

export class RelayControl {
  constructor(private deps: RelayDeps) {}

  add(raw: string, manual = false): boolean {
    if (this.deps.clearing?.())
      throw new Error("tentacle-viewer: relays are not editable while clearing local data");
    const url = normalizeRelayUrl(raw);
    if (!url) return false;
    const settings = this.deps.settings();
    const entry = settings.relays.find((r) => r.url === url);
    if (entry?.on) return true;
    if (entry && !manual) return false;
    if (entry) entry.on = true;
    else settings.relays.push({ url, on: true });
    this.deps.save();
    this.deps.onChanged(onRelays(settings));
    return true;
  }

  remove(url: string) {
    if (this.deps.clearing?.())
      throw new Error("tentacle-viewer: relays are not editable while clearing local data");
    const settings = this.deps.settings();
    const entry = settings.relays.find((r) => r.url === url);
    if (entry) entry.on = false;
    delete settings.positions[url];
    this.deps.save();
    this.deps.onChanged(onRelays(settings));
  }
}
