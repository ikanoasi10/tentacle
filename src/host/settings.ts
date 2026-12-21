import { SETTINGS_KEY } from "../constants";
import { normalizeRelayUrl, parsePubkey } from "../core/text";
import type { ViewerState } from "../viewer/state";
import { isValidCustomTheme } from "../viewer/custom-theme";

export type { RelayEntry } from "../viewer/state";
export { onRelays } from "../viewer/state";

export interface Settings extends ViewerState {
  legacyPubkey?: string;
}

export const emptySettings = (): Settings => ({ relays: [], positions: {} });

function isRelayEntry(r: unknown): r is { url: string; on: boolean } {
  if (!r || typeof r !== "object") return false;
  const { url, on } = r as { url?: unknown; on?: unknown };
  return typeof url === "string" && typeof on === "boolean";
}

function validPositions(raw: unknown): Record<string, { x: number; y: number }> {
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(([, v]) => {
      if (!v || typeof v !== "object") return false;
      const { x, y } = v as { x?: unknown; y?: unknown };
      return Number.isFinite(x) && Number.isFinite(y);
    }),
  ) as Record<string, { x: number; y: number }>;
}

export interface ParsedSettings {
  settings: Settings;
  scrub: boolean;
}

export function parseSettings(raw: string | null): ParsedSettings {
  try {
    if (raw) {
      const p = JSON.parse(raw) as Settings & Record<string, unknown>;
      if (Array.isArray(p.relays) && p.relays.every(isRelayEntry)) {
        const seen = new Set<string>();
        const relays = p.relays.flatMap((r) => {
          const url = normalizeRelayUrl(r.url);
          if (!url || seen.has(url)) return [];
          seen.add(url);
          return [{ url, on: r.on }];
        });
        const known = new Set([
          "relays",
          "positions",
          "pubkey",
          "feed",
          "theme",
          "customTheme",
          "dataSaver",
        ]);
        return {
          scrub: Object.keys(p).some((k) => !known.has(k)),
          settings: {
            relays,
            positions: validPositions(p.positions),
            legacyPubkey:
              typeof p.pubkey === "string" ? (parsePubkey(p.pubkey) ?? undefined) : undefined,
            feed:
              p.feed === "follow" || p.feed === "buzz"
                ? p.feed
                : p.feed === "recommend"
                  ? "buzz"
                  : undefined,
            theme:
              p.theme === "light" || p.theme === "dark" || p.theme === "custom"
                ? p.theme
                : undefined,
            customTheme: isValidCustomTheme(p.customTheme) ? p.customTheme : undefined,
            dataSaver: p.dataSaver === true ? true : undefined,
          },
        };
      }
    }
  } catch {}
  // allow-comment
  // No relays are baked in: relays are the user's free choice (Nostr is
  // decentralized), so a first run starts empty until they add some.
  return { settings: emptySettings(), scrub: false };
}

export function serializeSettings(settings: Settings): string {
  const relayUrls = new Set(settings.relays.map((r) => r.url));
  return JSON.stringify({
    relays: settings.relays,
    positions: Object.fromEntries(
      Object.entries(settings.positions).filter(([url]) => relayUrls.has(url)),
    ),
    feed: settings.feed,
    theme: settings.theme,
    customTheme: settings.customTheme,
    dataSaver: settings.dataSaver,
  });
}

export interface SettingsStore {
  load: () => Promise<Settings> | Settings;
  save: (settings: Settings) => boolean | void;
  clear: () => Promise<void> | void;
}

const scrubWarning = { shown: false };

export const localSettingsStore: SettingsStore = {
  load() {
    const raw = ((): string | null => {
      try {
        return localStorage.getItem(SETTINGS_KEY);
      } catch {
        return null;
      }
    })();
    const { settings, scrub } = parseSettings(raw);
    if (scrub) {
      try {
        localStorage.setItem(SETTINGS_KEY, serializeSettings(settings));
        scrubWarning.shown = false;
      } catch (error) {
        if (!scrubWarning.shown) {
          scrubWarning.shown = true;
          console.warn("tentacle-viewer: failed to save settings", error);
        }
      }
    }
    return settings;
  },
  save(settings) {
    try {
      localStorage.setItem(SETTINGS_KEY, serializeSettings(settings));
      return true;
    } catch (error) {
      console.warn("tentacle-viewer: failed to save settings", error);
      return false;
    }
  },
  clear() {
    try {
      localStorage.removeItem(SETTINGS_KEY);
    } catch (error) {
      console.warn("tentacle-viewer: failed to delete saved settings", error);
    }
  },
};

export function memorySettingsStore(): SettingsStore {
  const state: { settings: Settings } = { settings: emptySettings() };
  return {
    load: () => state.settings,
    save: (settings) => {
      state.settings = settings;
    },
    clear: () => {
      state.settings = emptySettings();
    },
  };
}
