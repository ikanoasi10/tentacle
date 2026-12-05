import type { NostrEvent } from "../types";

export interface NappletRelayResult {
  event: NostrEvent;
  sidecar?: { relayHints?: string[] };
}

export type NappletFilter = Record<string, unknown>;

export interface NappletIdentity {
  getPublicKey(): Promise<string>;
}

export interface NappletLink {
  open(url: string, options?: { label?: string }): Promise<unknown>;
}

export interface NappletResource {
  bytes(url: string): Promise<Blob>;
}

export interface NappletStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export interface NappletOutboxOptions {
  authors?: string[];
  timeoutMs?: number;
}

export interface NappletOutboxSubscription {
  on(event: "event", cb: (result: NappletRelayResult) => void): void;
  on(event: "closed", cb: (reason?: string) => void): void;
  close(): void;
}

export interface NappletOutboxResult {
  events: NappletRelayResult[];
  incomplete?: boolean;
  error?: string;
}

export interface NappletOutbox {
  subscribe(filters: NappletFilter[], options?: NappletOutboxOptions): NappletOutboxSubscription;
  query(filters: NappletFilter[], options?: NappletOutboxOptions): Promise<NappletOutboxResult>;
}

export interface NappletHost {
  outbox?: NappletOutbox;
  identity?: NappletIdentity;
  link?: NappletLink;
  resource?: NappletResource;
  storage?: NappletStorage;
}

declare global {
  interface Window {
    napplet?: NappletHost;
  }
}
