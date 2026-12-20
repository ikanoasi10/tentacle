import { parsePubkey } from "../../core/text";
import {
  emptySettings,
  parseSettings,
  serializeSettings,
  type Settings,
  type SettingsStore,
} from "../settings";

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

export function withoutLegacyPubkey(store: SettingsStore): SettingsStore {
  const strip = (settings: Settings): Settings => {
    delete settings.legacyPubkey;
    return settings;
  };
  return {
    load: () => {
      const loaded = store.load();
      return loaded instanceof Promise ? loaded.then(strip) : strip(loaded);
    },
    save: (settings) => store.save(settings),
    clear: () => store.clear(),
  };
}

export function sanitizeSettings(settings: Settings, pageOwnsKey: boolean): Settings {
  const parsed = parseSettings(serializeSettings(settings)).settings;
  return {
    ...parsed,
    relays: parsed.relays.map((entry) => ({ ...entry })),
    positions: Object.fromEntries(
      Object.entries(parsed.positions).map(([url, pos]) => [url, { ...pos }]),
    ),
    customTheme: parsed.customTheme ? { ...parsed.customTheme } : undefined,
    pubkey:
      pageOwnsKey && settings.pubkey ? (parsePubkey(settings.pubkey) ?? undefined) : undefined,
    legacyPubkey:
      pageOwnsKey && settings.legacyPubkey
        ? (parsePubkey(settings.legacyPubkey) ?? undefined)
        : undefined,
  };
}
