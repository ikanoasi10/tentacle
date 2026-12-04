import type { NostrEvent } from "../types";

export interface NappletRelayResult {
  event: NostrEvent;
  sidecar?: { relayHints?: string[] };
}

export interface NappletSubscription {
  close(): void;
}

export type NappletFilter = Record<string, unknown>;

export interface NappletRelay {
  subscribe(
    filters: NappletFilter[],
    onEvent: (result: NappletRelayResult) => void,
    onEose?: () => void,
  ): NappletSubscription;
  query(filters: NappletFilter[]): Promise<NappletRelayResult[]>;
}

export interface NappletIdentity {
  getPublicKey(): Promise<string>;
}

export interface NappletLink {
  open(url: string, options?: { label?: string }): Promise<unknown>;
}

export interface NappletResource {
  bytes(url: string): Promise<Blob>;
}

export interface NappletHost {
  relay?: NappletRelay;
  identity?: NappletIdentity;
  link?: NappletLink;
  resource?: NappletResource;
}

declare global {
  interface Window {
    napplet?: NappletHost;
  }
}
