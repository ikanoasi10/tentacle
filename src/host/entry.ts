import { embedRuntime } from "../viewer/runtime";
import { defineHost, type HostConfig } from "./host";
import { localSettingsStore } from "./settings";

export { hostInternal, type HostInternal, type TentacleHost } from "./host";
export { fetchReadRelays, type FetchedReadRelays } from "./read-relays";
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

// allow-comment
// This bundle is an auxiliary kit for building a host around the
// viewer, not part of the embed surface: the viewer bundle stays
// display-only, and login and storage choices stay with the page
// that assembles the host.
export function defineTentacleHost(
  config: Partial<TentacleHostConfig> = {},
  tag = "tentacle-host",
): void {
  defineHost(
    {
      ...config,
      settingsStore: config.settingsStore ?? localSettingsStore,
      hasStorage: config.hasStorage ?? true,
    },
    // allow-comment
    // Easy add is an explicit host action, so the lookup relays it
    // queries are enabled here; direct author-relay profile fetches
    // stay off, as in the embed.
    { ...embedRuntime, lookupEnabled: true },
    tag,
  );
}
