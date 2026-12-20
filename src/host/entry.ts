import { embedRuntime } from "../viewer/runtime";
import { defineHost, type HostConfig } from "./host";
import { fetchReadRelays as fetchReadRelaysFrom, type FetchedReadRelays } from "./read-relays";
import { emptySettings, localSettingsStore, type Settings, type SettingsStore } from "./settings";

export { hostInternal, type HostInternal, type TentacleHost } from "./host";
export type { FetchedReadRelays } from "./read-relays";
export {
  emptySettings,
  localSettingsStore,
  onRelays,
  parseSettings,
  serializeSettings,
  type ParsedSettings,
  type RelayEntry,
  type Settings,
  type SettingsStore,
} from "./settings";

export type TentacleHostConfig = Pick<
  HostConfig,
  | "settingsStore"
  | "initialSettings"
  | "hasStorage"
  | "buzzEnabled"
  | "login"
  | "pubkeyStore"
  | "getPubkey"
  | "onClear"
>;

function memorySettingsStore(): SettingsStore {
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

function withoutLegacyPubkey(store: SettingsStore): SettingsStore {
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

export function fetchReadRelays(
  pubkey: string,
  currentRelays: string[] = [],
  signal?: AbortSignal,
): Promise<FetchedReadRelays> {
  return fetchReadRelaysFrom(pubkey, currentRelays, true, signal);
}

// allow-comment
// This bundle is an auxiliary kit for building a host around the
// viewer, not part of the embed surface: the viewer bundle stays
// display-only, and login and storage choices stay with the page
// that assembles the host.
const kitState = { defined: false };

export function defineTentacleHost(
  config: Partial<TentacleHostConfig> = {},
  tag = "tentacle-host",
): void {
  if (!kitState.defined && customElements.get("tentacle-viewer"))
    console.warn(
      "tentacle-host: tentacle-viewer is already defined; load this bundle on its own, " +
        "not together with the viewer bundle",
    );
  kitState.defined = true;
  const hasStorage = config.hasStorage ?? true;
  const baseStore =
    config.settingsStore ?? (hasStorage ? localSettingsStore : memorySettingsStore());
  const ownsKey = !!(config.login || config.pubkeyStore || config.getPubkey);
  defineHost(
    {
      settingsStore: ownsKey ? baseStore : withoutLegacyPubkey(baseStore),
      initialSettings: config.initialSettings,
      hasStorage,
      buzzEnabled: config.buzzEnabled,
      login: config.login,
      pubkeyStore: config.pubkeyStore,
      getPubkey: config.getPubkey,
      onClear: config.onClear,
      // allow-comment
      // The default store shares the official page's storage key on
      // the same origin, so clearing has to stay in sync across tabs
      // or a cleared setting comes back on the next save.
      syncClear: baseStore === localSettingsStore,
    },
    {
      ...embedRuntime,
      buzzEnabled: config.buzzEnabled ?? true,
      // allow-comment
      // A host assembled from this kit behaves like the official
      // page for lookup relays: easy add and the follow-list
      // fallback may query them. Direct author-relay profile
      // fetches stay off, as in the embed.
      lookupEnabled: true,
    },
    tag,
  );
}
