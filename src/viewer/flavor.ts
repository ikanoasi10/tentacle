import type { PoolLike } from "../core/pool";

export interface HostLicense {
  name: string;
  version: string;
  license: string;
  text: string;
}

export interface ViewerFlavor {
  createPool(): PoolLike;
  openExternal?: (url: string, label?: string) => void;
  hosted?: boolean;
  stored?: boolean;
  buildLabel?: string;
  resolveImage?: (url: string) => Promise<string>;
  emptyHint: boolean;
  discoverNodes: boolean;
  relayListOnly: boolean;
  directProfileFetch: boolean;
  bootReady?: Promise<unknown>;
}
