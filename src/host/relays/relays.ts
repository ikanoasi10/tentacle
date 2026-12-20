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

  merge(rawUrls: string[]): boolean {
    if (this.deps.clearing?.())
      throw new Error("tentacle-viewer: relays are not editable while clearing local data");
    const settings = this.deps.settings();
    const urls = [
      ...new Set(
        rawUrls.map((url) => normalizeRelayUrl(url)).filter((url): url is string => url !== null),
      ),
    ];
    const changed = urls.some((url) => !settings.relays.find((r) => r.url === url)?.on);
    if (!changed) return false;
    urls.forEach((url) => {
      const entry = settings.relays.find((r) => r.url === url);
      if (entry) entry.on = true;
      else settings.relays.push({ url, on: true });
    });
    this.deps.save();
    this.deps.onChanged(onRelays(settings));
    return true;
  }

  sync(rawUrls: string[]): boolean {
    if (this.deps.clearing?.())
      throw new Error("tentacle-viewer: relays are not editable while clearing local data");
    const settings = this.deps.settings();
    const urls = [
      ...new Set(
        rawUrls.map((url) => normalizeRelayUrl(url)).filter((url): url is string => url !== null),
      ),
    ];
    const next = urls.map((url) => ({ url, on: true }));
    const same =
      next.length === settings.relays.length &&
      next.every((entry, index) => {
        const current = settings.relays[index];
        return current !== undefined && current.url === entry.url && current.on === entry.on;
      });
    if (same) return false;
    const urlSet = new Set(urls);
    settings.relays = next;
    settings.positions = Object.fromEntries(
      Object.entries(settings.positions).filter(([url]) => urlSet.has(url)),
    ) as Settings["positions"];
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
