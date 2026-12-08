import { PERSIST_DELAY_MS, SETTINGS_KEY } from "../constants";
import type { NappletStorage } from "./types";

export async function installNappletStorage(storage: NappletStorage | undefined): Promise<void> {
  const mem = new Map<string, string>();
  if (storage) {
    try {
      const saved = await storage.getItem(SETTINGS_KEY);
      if (saved !== null) mem.set(SETTINGS_KEY, saved);
    } catch {}
  }
  const state: { timer: number | undefined; pending: string | null; hasPending: boolean } = {
    timer: undefined,
    pending: null,
    hasPending: false,
  };
  const flush = () => {
    state.timer = undefined;
    if (!storage || !state.hasPending) return;
    state.hasPending = false;
    const v = state.pending;
    state.pending = null;
    if (v === null) void storage.removeItem(SETTINGS_KEY).catch(() => {});
    else void storage.setItem(SETTINGS_KEY, v).catch(() => {});
  };
  const persist = (v: string | null) => {
    if (!storage) return;
    state.pending = v;
    state.hasPending = true;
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
  Object.defineProperty(window, "localStorage", { value: ls, configurable: true });
}
