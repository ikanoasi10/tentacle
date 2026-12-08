import type { ViewerFlavor } from "../viewer/flavor";
import { NapPool } from "./nap-pool";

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
    stageClass: window.napplet?.storage ? "hosted stored" : "hosted",
    buildLabel: "napplet",
    emptyHint: false,
    discoverNodes: true,
    relayListOnly: true,
    directProfileFetch: false,
  };
}
