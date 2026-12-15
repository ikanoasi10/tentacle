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

try {
  const pk = await Promise.race([
    window.napplet?.identity?.getPublicKey(),
    new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 3000)),
  ]);
  if (pk) document.querySelector("tentacle-viewer")?.setAttribute("pubkey", pk);
} catch {}

const { defineViewer } = await import("../viewer/viewer");
defineViewer(nappletFlavor());
document.getElementById("boot")?.remove();
