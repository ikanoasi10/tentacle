import { PERSIST_DELAY_MS, SETTINGS_KEY } from "../constants";
import type { NappletStorage } from "./types";

const flushState: { flush: () => Promise<void> } = { flush: async () => {} };

export function flushNappletStorage(): Promise<void> {
  return flushState.flush();
}

export async function installNappletStorage(storage: NappletStorage | undefined): Promise<void> {
  const mem = new Map<string, string>();
  if (storage) {
    try {
      const saved = await storage.getItem(SETTINGS_KEY);
      if (saved !== null) mem.set(SETTINGS_KEY, saved);
    } catch {}
  }
  const state: {
    timer: number | undefined;
    pending: { v: string | null } | undefined;
    chain: Promise<void>;
  } = {
    timer: undefined,
    pending: undefined,
    chain: Promise.resolve(),
  };
  const flush = () => {
    state.timer = undefined;
    if (!storage || !state.pending) return;
    const v = state.pending.v;
    state.pending = undefined;
    state.chain = state.chain
      .then(async () => {
        if (v === null) await storage.removeItem(SETTINGS_KEY);
        else await storage.setItem(SETTINGS_KEY, v);
      })
      .catch((error: unknown) => {
        console.warn("tentacle-viewer: failed to save settings", error);
      });
  };
  const persist = (v: string | null) => {
    if (!storage) return;
    state.pending = { v };
    if (v === null) {
      flush();
      return;
    }
    if (state.timer === undefined) state.timer = window.setTimeout(flush, PERSIST_DELAY_MS);
  };
  const ls: Storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const s = String(v);
      mem.set(k, s);
      if (k === SETTINGS_KEY) persist(s);
    },
    removeItem: (k: string) => {
      mem.delete(k);
      if (k === SETTINGS_KEY) persist(null);
    },
    clear: () => {
      const had = mem.has(SETTINGS_KEY);
      mem.clear();
      if (had) persist(null);
    },
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() {
      return mem.size;
    },
  };
  flushState.flush = async () => {
    flush();
    await state.chain;
  };
  Object.defineProperty(window, "localStorage", { value: ls, configurable: true });
}
