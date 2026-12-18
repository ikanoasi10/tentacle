import { PERSIST_DELAY_MS, SETTINGS_KEY } from "../constants";
import { scheduleTimeout } from "../core/schedule";
import {
  emptySettings,
  parseSettings,
  serializeSettings,
  type Settings,
  type SettingsStore,
} from "../host/settings";
import type { NappletStorage } from "./types";

export function nappletSettingsStore(storage: NappletStorage | undefined): {
  store: SettingsStore;
  flush: () => Promise<void>;
} {
  const state: {
    timer: number | undefined;
    pending: string | null | undefined;
    chain: Promise<void>;
  } = { timer: undefined, pending: undefined, chain: Promise.resolve() };
  const flushNow = () => {
    state.timer = undefined;
    if (!storage || state.pending === undefined) return;
    const value = state.pending;
    state.pending = undefined;
    state.chain = state.chain
      .then(async () => {
        if (value === null) await storage.removeItem(SETTINGS_KEY);
        else await storage.setItem(SETTINGS_KEY, value);
      })
      .catch((error: unknown) => {
        console.warn("tentacle-viewer: failed to save settings", error);
      });
  };
  const persist = (value: string | null) => {
    if (!storage) return;
    state.pending = value;
    if (value === null) {
      flushNow();
      return;
    }
    if (state.timer === undefined) state.timer = scheduleTimeout(flushNow, PERSIST_DELAY_MS);
  };
  return {
    store: {
      async load(): Promise<Settings> {
        if (!storage) return emptySettings();
        try {
          const { settings, scrub } = parseSettings(await storage.getItem(SETTINGS_KEY));
          if (scrub) persist(serializeSettings(settings));
          return settings;
        } catch {
          return emptySettings();
        }
      },
      save(settings) {
        persist(serializeSettings(settings));
      },
      async clear() {
        persist(null);
        flushNow();
        await state.chain;
      },
    },
    flush: async () => {
      flushNow();
      await state.chain;
    },
  };
}
