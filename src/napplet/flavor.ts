import type { ViewerFlavor } from "../viewer/flavor";
import { NapPool } from "./nap-pool";

export function nappletFlavor(): ViewerFlavor {
  const link = window.napplet?.link;
  return {
    createPool: () => new NapPool(window.napplet?.relay),
    openExternal: link
      ? (url, label) => {
          void link.open(url, { label });
        }
      : undefined,
    stageClass: "hosted",
    buildLabel: "napplet",
    emptyHint: false,
    discoverNodes: true,
  };
}
