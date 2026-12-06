import { nappletFlavor } from "./flavor";
import { installNappletStorage } from "./storage-bridge";

await installNappletStorage(window.napplet?.storage);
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
document.getElementById("boot")?.remove();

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
