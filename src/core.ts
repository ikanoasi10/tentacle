// Tentacle core: relay connections, aggregation, profiles. No DOM here.

import {
  verifyEvent,
  generateSecretKey,
  getPublicKey,
  finalizeEvent,
  type Event,
} from "nostr-tools/pure";
import { npubEncode } from "nostr-tools/nip19";

export type NostrEvent = Event;

export interface ShowItem {
  event: NostrEvent;
  relays: string[];
}

export type RelayStatus = "connecting" | "open" | "closed" | "error";

const sinceNow = () => Math.floor(Date.now() / 1000);

class RelayConnection {
  ws: WebSocket | null = null;
  status: RelayStatus = "closed";
  private retry: number | undefined;
  private closedByUs = false;

  constructor(
    readonly url: string,
    private pool: RelayPool,
  ) {}

  connect() {
    this.closedByUs = false;
    this.setStatus("connecting");
    try {
      this.ws = new WebSocket(this.url);
    } catch {
      this.setStatus("error");
      this.scheduleRetry();
      return;
    }
    this.ws.onopen = () => {
      this.setStatus("open");
      this.send(["REQ", this.pool.subId, { kinds: [1], since: sinceNow() }]);
      this.pool.flushProfileSubs(this);
    };
    this.ws.onmessage = (msg) => this.onMessage(String(msg.data));
    this.ws.onerror = () => this.setStatus("error");
    this.ws.onclose = () => {
      this.setStatus("closed");
      if (!this.closedByUs) this.scheduleRetry();
    };
  }

  close() {
    this.closedByUs = true;
    window.clearTimeout(this.retry);
    try {
      this.ws?.close();
    } catch {
      /* noop */
    }
    this.ws = null;
    this.setStatus("closed");
  }

  send(data: unknown[]) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    }
  }

  private setStatus(s: RelayStatus) {
    this.status = s;
    this.pool.onStatus(this.url, s);
  }

  private scheduleRetry() {
    window.clearTimeout(this.retry);
    this.retry = window.setTimeout(() => this.connect(), 5000);
  }

  private onMessage(data: string) {
    let parsed: unknown[];
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (!Array.isArray(parsed)) return;
    const [type, a, b] = parsed as [string, unknown, unknown];
    if (type === "EVENT" && b && typeof b === "object") {
      const ev = b as NostrEvent;
      try {
        if (!verifyEvent(ev)) return;
      } catch {
        return;
      }
      if (ev.kind === 1) this.pool.onEvent(ev, this.url);
      else if (ev.kind === 0) this.pool.onProfile(ev);
    } else if (type === "AUTH" && typeof a === "string") {
      // NIP-42: sign the challenge with the ephemeral key.
      const authEvent = finalizeEvent(
        {
          kind: 22242,
          created_at: Math.floor(Date.now() / 1000),
          tags: [
            ["relay", this.url],
            ["challenge", a],
          ],
          content: "",
        },
        this.pool.secretKey,
      );
      this.send(["AUTH", authEvent]);
    }
  }
}

export class RelayPool {
  readonly subId = "tentacle-main";
  readonly secretKey = generateSecretKey();
  readonly publicKey = getPublicKey(this.secretKey);
  private relays = new Map<string, RelayConnection>();
  private profileAuthors = new Set<string>();
  private profileWanted = new Set<string>();

  onEvent: (ev: NostrEvent, relay: string) => void = () => {};
  onProfile: (ev: NostrEvent) => void = () => {};
  onStatus: (url: string, s: RelayStatus) => void = () => {};

  setRelays(urls: string[]) {
    for (const [url, conn] of this.relays) {
      if (!urls.includes(url)) {
        conn.close();
        this.relays.delete(url);
      }
    }
    for (const url of urls) {
      if (!this.relays.has(url)) {
        const conn = new RelayConnection(url, this);
        this.relays.set(url, conn);
        conn.connect();
      }
    }
  }

  statusOf(url: string): RelayStatus {
    return this.relays.get(url)?.status ?? "closed";
  }

  /** Ask all relays for kind:0 of the given authors (batched, deduped). */
  wantProfiles(pubkeys: string[]) {
    let added = false;
    for (const pk of pubkeys) {
      if (!this.profileAuthors.has(pk) && !this.profileWanted.has(pk)) {
        this.profileWanted.add(pk);
        added = true;
      }
    }
    if (added) {
      for (const conn of this.relays.values()) this.flushProfileSubs(conn);
    }
  }

  flushProfileSubs(conn: RelayConnection) {
    if (conn.status !== "open" || this.profileWanted.size === 0) return;
    const authors = [...this.profileWanted];
    this.profileWanted.clear();
    for (const a of authors) this.profileAuthors.add(a);
    // Chunk authors to keep each REQ small.
    for (let i = 0; i < authors.length; i += 50) {
      const chunk = authors.slice(i, i + 50);
      conn.send([
        "REQ",
        `tentacle-prof-${i / 50}-${chunk[0].slice(0, 8)}`,
        { kinds: [0], authors: chunk },
      ]);
    }
  }
}

/**
 * Heuristic for kind:1 posts that are not human-readable text: encrypted
 * payloads some clients publish as kind:1, base64/hex blobs, and symbol
 * spam common on large relays. Conservative: normal prose in any language,
 * emoji and short posts always pass.
 */
export function looksLikeGarbage(content: string): boolean {
  const t = content.trim();
  if (!t) return true;
  if (!/\s/.test(t)) {
    // One unbroken token: a long base64 or hex string is a blob, not a post.
    if (t.length >= 120 && /^[A-Za-z0-9+/=_-]+$/.test(t)) return true;
    if (t.length >= 96 && /^[0-9a-fA-F]+$/.test(t)) return true;
  }
  const chars = [...t];
  if (chars.length >= 30) {
    const readable = chars.filter((c) => /[\p{L}\p{N}]/u.test(c)).length;
    if (readable / chars.length < 0.35) return true;
  }
  return false;
}

/** Aggregates duplicate deliveries of the same event across relays. */
export class Aggregator {
  private pending = new Map<string, { event: NostrEvent; relays: Set<string>; timer: number }>();
  private queue: ShowItem[] = [];
  private shown = new Set<string>();

  onShow: (item: ShowItem) => void = () => {};
  onExtraCopy: (eventId: string, relay: string) => void = () => {};
  canShow: () => boolean = () => true;

  constructor(private windowMs = 2000) {}

  push(ev: NostrEvent, relay: string) {
    if (looksLikeGarbage(ev.content)) return;
    if (this.shown.has(ev.id)) {
      this.onExtraCopy(ev.id, relay);
      return;
    }
    const cur = this.pending.get(ev.id);
    if (cur) {
      cur.relays.add(relay);
      return;
    }
    const entry = {
      event: ev,
      relays: new Set<string>([relay]),
      timer: window.setTimeout(() => this.release(ev.id), this.windowMs),
    };
    this.pending.set(ev.id, entry);
  }

  private release(id: string) {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    this.shown.add(id);
    // Keep the shown-set bounded.
    if (this.shown.size > 500) {
      const it = this.shown.values();
      for (let i = 0; i < 200; i++) this.shown.delete(it.next().value as string);
    }
    this.queue.push({ event: entry.event, relays: [...entry.relays] });
    if (this.queue.length > 30) this.queue.splice(0, this.queue.length - 30);
    this.drain();
  }

  drain() {
    while (this.queue.length > 0 && this.canShow()) {
      const item = this.queue.shift() as ShowItem;
      this.onShow(item);
    }
  }
}

export interface Profile {
  name?: string;
  picture?: string;
}

export class ProfileStore {
  private mem = new Map<string, Profile>();
  private db: Promise<IDBDatabase> | null = null;
  onUpdate: (pubkey: string, p: Profile) => void = () => {};

  get(pubkey: string): Profile | undefined {
    return this.mem.get(pubkey);
  }

  async load(pubkey: string): Promise<Profile | undefined> {
    const hit = this.mem.get(pubkey);
    if (hit) return hit;
    const db = await this.open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      const req = db.transaction("profiles").objectStore("profiles").get(pubkey);
      req.onsuccess = () => {
        const v = req.result as Profile | undefined;
        if (v) this.mem.set(pubkey, v);
        resolve(v);
      };
      req.onerror = () => resolve(undefined);
    });
  }

  put(ev: NostrEvent) {
    let parsed: { name?: string; display_name?: string; picture?: string };
    try {
      parsed = JSON.parse(ev.content);
    } catch {
      return;
    }
    const p: Profile = {
      name: parsed.display_name || parsed.name,
      picture: parsed.picture,
    };
    this.mem.set(ev.pubkey, p);
    this.onUpdate(ev.pubkey, p);
    void this.open().then((db) => {
      if (!db) return;
      db.transaction("profiles", "readwrite")
        .objectStore("profiles")
        .put({ ...p, pubkey: ev.pubkey });
    });
  }

  private open(): Promise<IDBDatabase | null> {
    if (!this.db) {
      this.db = new Promise((resolve) => {
        try {
          const req = indexedDB.open("tentacle", 1);
          req.onupgradeneeded = () => {
            req.result.createObjectStore("profiles", { keyPath: "pubkey" });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null as unknown as IDBDatabase);
        } catch {
          resolve(null as unknown as IDBDatabase);
        }
      });
    }
    return this.db;
  }
}

export function shortNpub(pubkey: string): string {
  try {
    const n = npubEncode(pubkey);
    return `${n.slice(0, 12)}…${n.slice(-4)}`;
  } catch {
    return `${pubkey.slice(0, 8)}…`;
  }
}
