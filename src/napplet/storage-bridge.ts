import { SETTINGS_KEY } from "../constants";
import type { NappletStorage } from "./types";

const PERSIST_DELAY_MS = 250;

export async function installNappletStorage(storage: NappletStorage | undefined): Promise<void> {
  const mem = new Map<string, string>();
  if (storage) {
    try {
      const saved = await storage.getItem(SETTINGS_KEY);
      if (saved !== null) mem.set(SETTINGS_KEY, saved);
    } catch {}
  }
  let timer: number | undefined;
  let pending: string | null = null;
  let hasPending = false;
  const flush = () => {
    timer = undefined;
    if (!storage || !hasPending) return;
    hasPending = false;
    const v = pending;
    pending = null;
    if (v === null) void storage.removeItem(SETTINGS_KEY).catch(() => {});
    else void storage.setItem(SETTINGS_KEY, v).catch(() => {});
  };
  const persist = (v: string | null) => {
    if (!storage) return;
    pending = v;
    hasPending = true;
    if (timer === undefined) timer = window.setTimeout(flush, PERSIST_DELAY_MS);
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
