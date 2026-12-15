import type { ViewerFlavor } from "../viewer/flavor";
import { NapPool } from "./nap-pool";
import { flushNappletStorage } from "./storage-bridge";

export function nappletFlavor(): ViewerFlavor {
  const link = window.napplet?.link;
  const resource = window.napplet?.resource;
  return {
    createPool: () => new NapPool(window.napplet?.outbox),
    openExternal: link
      ? (url, label) => {
          void link.open(url, { label });
        }
      : undefined,
    resolveImage: resource
      ? async (url) => URL.createObjectURL(await resource.bytes(url))
      : undefined,
    hosted: true,
    hasStorage: Boolean(window.napplet?.storage),
    buildLabel: "napplet",
    onClearLocalData: () => flushNappletStorage(),
  };
}
