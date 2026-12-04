import { nappletFlavor } from "./flavor";

function installMemoryStorage(): void {
  const mem = new Map<string, string>();
  const storage: Storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() {
      return mem.size;
    },
  };
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
}

installMemoryStorage();
Object.defineProperty(window, "indexedDB", {
  value: {
    open: () => {
      throw new Error("indexedDB is not available in a napplet");
    },
  },
  configurable: true,
});

const { defineViewer } = await import("../viewer/viewer");
defineViewer(nappletFlavor());

interface NappletViewerEl extends HTMLElement {
  setPubkey?: (v: string) => boolean;
}

try {
  const pk = await window.napplet?.identity?.getPublicKey();
  if (pk) {
    const el = document.querySelector("tentacle-viewer") as NappletViewerEl | null;
    el?.setPubkey?.(pk);
  }
} catch {}
