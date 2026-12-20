import { normalizeRelayUrl, normalizedRelayUrls } from "../../core/text";
import { onRelays, type Settings } from "../settings";

interface RelayDeps {
  settings: () => Settings;
  clearing?: () => boolean;
  save: () => void;
  onChanged: (urls: string[]) => void;
}

export class RelayControl {
  constructor(private deps: RelayDeps) {}

  private assertEditable() {
    if (this.deps.clearing?.())
      throw new Error("tentacle-viewer: relays are not editable while clearing local data");
  }

  private commit(settings: Settings) {
    this.deps.save();
    this.deps.onChanged(onRelays(settings));
  }

  private turnOn(settings: Settings, url: string): boolean {
    const entry = settings.relays.find((r) => r.url === url);
    if (entry?.on) return false;
    if (entry) entry.on = true;
    else settings.relays.push({ url, on: true });
    return true;
  }

  add(raw: string, manual = false): boolean {
    this.assertEditable();
    const url = normalizeRelayUrl(raw);
    if (!url) return false;
    const settings = this.deps.settings();
    const entry = settings.relays.find((r) => r.url === url);
    if (entry?.on) return true;
    if (entry && !manual) return false;
    this.turnOn(settings, url);
    this.commit(settings);
    return true;
  }

  merge(rawUrls: string[]): boolean {
    this.assertEditable();
    const settings = this.deps.settings();
    const changed = normalizedRelayUrls(rawUrls)
      .map((url) => this.turnOn(settings, url))
      .some(Boolean);
    if (!changed) return false;
    this.commit(settings);
    return true;
  }

  sync(rawUrls: string[]): boolean {
    this.assertEditable();
    const settings = this.deps.settings();
    const urls = normalizedRelayUrls(rawUrls);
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
    this.commit(settings);
    return true;
  }

  remove(url: string) {
    this.assertEditable();
    const settings = this.deps.settings();
    const entry = settings.relays.find((r) => r.url === url);
    if (entry) entry.on = false;
    delete settings.positions[url];
    this.commit(settings);
  }
}
