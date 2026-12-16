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

void window.napplet?.identity
  ?.getPublicKey()
  .then((pk) => {
    if (pk) document.querySelector("tentacle-viewer")?.setAttribute("pubkey", pk);
  })
  .catch(() => {});
