import {
  CACHE_RETENTION_MS,
  DB_NAME,
  DB_VERSION,
  MISS_TTL_MS,
  STORE_CACHE_CAP,
} from "../constants";
import { isHttpUrl, normalizeRelayUrl, sanitizeName, writeRelaysOf } from "./text";
import { type NostrEvent } from "../types";

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("profiles"))
          db.createObjectStore("profiles", { keyPath: "pubkey" });
        if (!db.objectStoreNames.contains("misses"))
          db.createObjectStore("misses", { keyPath: "pubkey" });
        if (!db.objectStoreNames.contains("lists"))
          db.createObjectStore("lists", { keyPath: "pubkey" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function normalizedRelayUrls(urls: string[]): string[] {
  return [...new Set(urls.map((u) => normalizeRelayUrl(u)).filter((u): u is string => !!u))];
}

export function relayListFromEvent(ev: NostrEvent, fetchedAt: number): StoredRelayList {
  return {
    pubkey: ev.pubkey,
    relays: normalizedRelayUrls(writeRelaysOf(ev)),
    createdAt: ev.created_at,
    eventId: ev.id,
    fetchedAt,
  };
}

export interface StoredRelayList {
  pubkey: string;
  relays: string[];
  createdAt: number;
  eventId: string;
  fetchedAt: number;
}

export function cacheKeysToPrune(
  entries: ReadonlyArray<{ pubkey: string; at: number }>,
  cap: number,
  cutoff: number,
): string[] {
  const sorted = [...entries].sort((a, b) => a.at - b.at || (a.pubkey < b.pubkey ? -1 : 1));
  const expired = sorted.filter((e) => e.at < cutoff);
  const fresh = sorted.filter((e) => e.at >= cutoff);
  const overflow = fresh.slice(0, Math.max(0, fresh.length - cap));
  return [...expired, ...overflow].map((e) => e.pubkey);
}

function trimMem<T>(mem: Map<string, T>, atOf: (rec: T) => number): boolean {
  if (mem.size <= STORE_CACHE_CAP) return false;
  const entries = [...mem].map(([pubkey, rec]) => ({ pubkey, at: atOf(rec) }));
  cacheKeysToPrune(entries, STORE_CACHE_CAP, Number.NEGATIVE_INFINITY).forEach((k) =>
    mem.delete(k),
  );
  return true;
}

function clearStores(db: IDBDatabase, names: string[]): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(names, "readwrite");
      names.forEach((name) => tx.objectStore(name).clear());
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

abstract class BaseStore {
  private db: Promise<IDBDatabase | null> | null = null;

  async ready(): Promise<void> {
    await this.open();
    await this.prune();
  }

  protected abstract prune(): Promise<void>;

  protected async pruneStore<T extends { pubkey: string }>(
    name: string,
    atOf: (rec: T) => number,
    retentionMs: number,
  ): Promise<void> {
    const db = await this.open();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(name, "readwrite");
        const store = tx.objectStore(name);
        const req = store.getAll();
        req.onsuccess = () => {
          const records = req.result as T[];
          const keys = cacheKeysToPrune(
            records.map((r) => ({ pubkey: r.pubkey, at: atOf(r) })),
            STORE_CACHE_CAP,
            Date.now() - retentionMs,
          );
          keys.forEach((k) => store.delete(k));
        };
        req.onerror = () => resolve();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  protected open(): Promise<IDBDatabase | null> {
    if (!this.db) this.db = openDatabase();
    return this.db;
  }
}

export class RelayListStore extends BaseStore {
  private mem = new Map<string, StoredRelayList>();

  get(pubkey: string): StoredRelayList | undefined {
    return this.mem.get(pubkey);
  }

  async load(pubkey: string): Promise<StoredRelayList | undefined> {
    const hit = this.mem.get(pubkey);
    if (hit) return hit;
    const db = await this.open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const req = db.transaction("lists").objectStore("lists").get(pubkey);
        req.onsuccess = () => {
          const raw = req.result as StoredRelayList | undefined;
          const cur = this.mem.get(pubkey);
          if (raw && isNewerReplaceable({ created_at: raw.createdAt, id: raw.eventId }, cur))
            this.mem.set(pubkey, raw);
          resolve(this.mem.get(pubkey));
        };
        req.onerror = () => resolve(this.mem.get(pubkey));
      } catch {
        resolve(this.mem.get(pubkey));
      }
    });
  }

  put(ev: NostrEvent) {
    if (ev.kind !== 10002) return;
    if (!isNewerReplaceable(ev, this.mem.get(ev.pubkey))) return;
    const rec = relayListFromEvent(ev, Date.now());
    this.mem.set(ev.pubkey, rec);
    if (trimMem(this.mem, (r) => r.fetchedAt)) void this.prune();
    void this.open().then((db) => {
      if (!db || this.mem.get(ev.pubkey) !== rec) return;
      try {
        const store = db.transaction("lists", "readwrite").objectStore("lists");
        const get = store.get(ev.pubkey);
        get.onsuccess = () => {
          const cur = get.result as StoredRelayList | undefined;
          if (isNewerReplaceable(ev, cur)) store.put(rec);
          else if (cur) this.mem.set(ev.pubkey, cur);
        };
      } catch {}
    });
  }

  async clear() {
    this.mem.clear();
    const db = await this.open();
    if (!db) return;
    await clearStores(db, ["lists"]);
  }

  protected async prune(): Promise<void> {
    await this.pruneStore<StoredRelayList>("lists", (r) => r.fetchedAt ?? 0, CACHE_RETENTION_MS);
  }
}

export interface Profile {
  name?: string;
  picture?: string;
}

export interface StoredProfile extends Profile {
  pubkey: string;
  createdAt: number;
  eventId: string;
  fetchedAt: number;
}

export function isNewerReplaceable(
  ev: { created_at: number; id: string },
  cur: { createdAt: number; eventId: string } | undefined,
): boolean {
  if (!cur) return true;
  if (ev.created_at !== cur.createdAt) return ev.created_at > cur.createdAt;
  return ev.id < cur.eventId;
}

type ProfileContent = { name?: string; display_name?: string; picture?: string };

function parseProfileContent(content: string): ProfileContent | null {
  try {
    return JSON.parse(content) as ProfileContent;
  } catch {
    return null;
  }
}

export function profileFromEvent(ev: NostrEvent, fetchedAt: number): StoredProfile | null {
  const parsed = parseProfileContent(ev.content);
  if (!parsed) return null;
  return {
    pubkey: ev.pubkey,
    name: sanitizeName(parsed.display_name) || sanitizeName(parsed.name),
    picture: isHttpUrl(parsed.picture) ? parsed.picture : undefined,
    createdAt: ev.created_at,
    eventId: ev.id,
    fetchedAt,
  };
}

export function storedProfileFromRaw(pubkey: string, raw: Partial<StoredProfile>): StoredProfile {
  return {
    pubkey,
    name: sanitizeName(raw.name),
    picture: isHttpUrl(raw.picture) ? raw.picture : undefined,
    createdAt: raw.createdAt ?? 0,
    eventId: raw.eventId ?? "",
    fetchedAt: raw.fetchedAt ?? 0,
  };
}

export class ProfileStore extends BaseStore {
  private mem = new Map<string, StoredProfile>();
  private missMem = new Map<string, number>();
  onUpdate: (pubkey: string, p: Profile) => void = () => {};

  get(pubkey: string): StoredProfile | undefined {
    return this.mem.get(pubkey);
  }

  async load(pubkey: string): Promise<StoredProfile | undefined> {
    const hit = this.mem.get(pubkey);
    if (hit) return hit;
    const db = await this.open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const req = db.transaction("profiles").objectStore("profiles").get(pubkey);
        req.onsuccess = () => {
          const raw = req.result as Partial<StoredProfile> | undefined;
          if (!raw) return resolve(this.mem.get(pubkey));
          const v = storedProfileFromRaw(pubkey, raw);
          if (isNewerReplaceable({ created_at: v.createdAt, id: v.eventId }, this.mem.get(pubkey)))
            this.mem.set(pubkey, v);
          resolve(this.mem.get(pubkey));
        };
        req.onerror = () => resolve(this.mem.get(pubkey));
      } catch {
        resolve(this.mem.get(pubkey));
      }
    });
  }

  put(ev: NostrEvent) {
    const rec = profileFromEvent(ev, Date.now());
    if (!rec) return;
    if (!isNewerReplaceable(ev, this.mem.get(ev.pubkey))) return;
    this.mem.set(ev.pubkey, rec);
    if (trimMem(this.mem, (r) => r.fetchedAt)) void this.prune();
    this.missMem.delete(ev.pubkey);
    this.onUpdate(ev.pubkey, rec);
    void this.open().then((db) => {
      if (!db || this.mem.get(ev.pubkey) !== rec) return;
      try {
        const store = db.transaction("profiles", "readwrite").objectStore("profiles");
        const get = store.get(ev.pubkey);
        get.onsuccess = () => {
          const raw = get.result as Partial<StoredProfile> | undefined;
          const cur = raw ? storedProfileFromRaw(ev.pubkey, raw) : undefined;
          if (isNewerReplaceable(ev, cur)) store.put(rec);
          else if (cur) this.mem.set(ev.pubkey, cur);
        };
      } catch {}
      try {
        db.transaction("misses", "readwrite").objectStore("misses").delete(ev.pubkey);
      } catch {}
    });
  }

  async missAt(pubkey: string): Promise<number | undefined> {
    const m = this.missMem.get(pubkey);
    if (m) return m;
    const db = await this.open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const req = db.transaction("misses").objectStore("misses").get(pubkey);
        req.onsuccess = () => {
          const v = (req.result as { at: number } | undefined)?.at;
          if (v) this.missMem.set(pubkey, v);
          resolve(v);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  async putMiss(pubkey: string) {
    const at = Date.now();
    this.missMem.set(pubkey, at);
    if (trimMem(this.missMem, (v) => v)) void this.prune();
    const db = await this.open();
    if (!db) return;
    try {
      db.transaction("misses", "readwrite").objectStore("misses").put({ pubkey, at });
    } catch {}
  }

  async clear() {
    this.mem.clear();
    this.missMem.clear();
    const db = await this.open();
    if (!db) return;
    await clearStores(db, ["profiles", "misses"]);
  }

  protected async prune(): Promise<void> {
    await Promise.all([
      this.pruneStore<StoredProfile>("profiles", (r) => r.fetchedAt ?? 0, CACHE_RETENTION_MS),
      this.pruneStore<{ pubkey: string; at: number }>("misses", (r) => r.at ?? 0, MISS_TTL_MS),
    ]);
  }
}
