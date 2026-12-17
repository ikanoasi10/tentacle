import { RelayPool, type PoolLike } from "../core/pool";

export interface HostLicense {
  name: string;
  version: string;
  license: string;
  text: string;
}

// allow-comment
// Runtime capabilities are how the surrounding page (official page,
// napplet shell) supplies transport and platform services. They are
// not user-facing configuration: that crosses the element boundary
// as attributes, methods, and events only.
export interface ViewerRuntime {
  createPool: () => PoolLike;
  buzzEnabled: boolean;
  lookupEnabled: boolean;
  directProfileFetch: boolean;
  wakeLockAlways: boolean;
  autoMountNodes: boolean;
  licenses?: HostLicense[];
  openExternal?: (url: string, label?: string) => void;
  buildLabel?: string;
  resolveImage?: (url: string) => Promise<string>;
  bootReady?: Promise<unknown>;
}

export const browserRuntime: ViewerRuntime = {
  createPool: () => new RelayPool(),
  buzzEnabled: true,
  lookupEnabled: true,
  directProfileFetch: true,
  wakeLockAlways: false,
  autoMountNodes: false,
};

// allow-comment
// The embed must not connect anywhere the relays attribute did not
// name, so lookup relays and direct author-relay profile fetches stay
// off here; only the official host turns them on.
export const embedRuntime: ViewerRuntime = {
  ...browserRuntime,
  lookupEnabled: false,
  directProfileFetch: false,
};
