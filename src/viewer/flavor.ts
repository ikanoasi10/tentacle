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
  hosted: boolean;
  hasStorage: boolean;
  buildLabel?: string;
  resolveImage?: (url: string) => Promise<string>;
  bootReady?: Promise<unknown>;
  login?: { launch: () => void; logout: () => void };
  onClearLocalData?: () => void | Promise<void>;
}
