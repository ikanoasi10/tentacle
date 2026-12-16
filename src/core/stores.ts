import {
  AUTHOR_LIST_FRESH_MS,
  CACHE_RETENTION_MS,
  DB_NAME,
  DB_VERSION,
  MISS_TTL_MS,
  STORE_CACHE_CAP,
} from "../constants";
import {
  expirationAt,
  isExpiredAt,
  isHttpUrl,
  normalizeRelayUrl,
  sanitizeName,
  writeRelaysOf,
} from "./text";
import { type NostrEvent } from "../types";

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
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
      req.onerror = () => reject(req.error);
    } catch (error) {
      failOpen(error, resolve, reject);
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
    expiresAt: expirationAt(ev),
  };
}

function validExpiresAt(value: unknown): number | undefined {
  return Number.isFinite(value) && (value as number) >= 0 ? (value as number) : undefined;
}

function recordExpired(rec: { expiresAt?: number } | undefined): boolean {
  return (validExpiresAt(rec?.expiresAt) ?? Infinity) <= Date.now() / 1000;
}

export interface StoredRelayList {
  pubkey: string;
  relays: string[];
  createdAt: number;
  eventId: string;
  fetchedAt: number;
  expiresAt?: number;
}

export function authorRelaysForLines(
  rec: StoredRelayList | undefined,
  now: number,
): Set<string> | null {
  if (!rec) return null;
  const age = now - rec.fetchedAt;
  if (!(age >= 0 && age <= AUTHOR_LIST_FRESH_MS)) return null;
  return new Set(rec.relays);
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

function trimMem<T>(mem: Map<string, T>, atOf: (rec: T) => number): string[] {
  if (mem.size <= STORE_CACHE_CAP) return [];
  const entries = [...mem].map(([pubkey, rec]) => ({ pubkey, at: atOf(rec) }));
  const keys = cacheKeysToPrune(entries, STORE_CACHE_CAP, Number.NEGATIVE_INFINITY);
  keys.forEach((k) => mem.delete(k));
  return keys;
}

function pruneStoreInTx<T extends { pubkey: string }>(
  store: IDBObjectStore,
  atOf: (rec: T) => number,
  retentionMs: number,
) {
  const count = store.count();
  count.onsuccess = () => {
    if (count.result <= STORE_CACHE_CAP) return;
    const req = store.getAll();
    req.onsuccess = () => {
      const records = req.result as T[];
      cacheKeysToPrune(
        records.map((r) => ({ pubkey: r.pubkey, at: atOf(r) })),
        STORE_CACHE_CAP,
        Date.now() - retentionMs,
      ).forEach((k) => store.delete(k));
    };
  };
}

function clearStores(db: IDBDatabase, names: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(names, "readwrite");
      names.forEach((name) => tx.objectStore(name).clear());
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    } catch (error) {
      reject(error);
    }
  });
}

abstract class BaseStore {
  private db: Promise<IDBDatabase | null> | null = null;
  protected generation = 0;
  private suspendCount = 0;

  suspend() {
    this.suspendCount += 1;
  }

  resume() {
    this.suspendCount = Math.max(0, this.suspendCount - 1);
  }

  protected get suspended(): boolean {
    return this.suspendCount > 0;
  }

  protected beginClear() {
    this.generation += 1;
  }

  async ready(): Promise<void> {
    await this.open();
    await this.prune();
  }

  protected abstract prune(): Promise<void>;

  protected async pruneStore<T extends { pubkey: string }>(
    name: string,
    atOf: (rec: T) => number,
    retentionMs: number,
    shouldPrune: (rec: T) => boolean = () => false,
  ): Promise<void> {
    const generation = this.generation;
    const db = await this.open();
    if (!db || generation !== this.generation) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(name, "readwrite");
        const store = tx.objectStore(name);
        const req = store.getAll();
        req.onsuccess = () => {
          if (generation !== this.generation) return;
          const records = req.result as T[];
          const keys = cacheKeysToPrune(
            records.map((r) => ({ pubkey: r.pubkey, at: atOf(r) })),
            STORE_CACHE_CAP,
            Date.now() - retentionMs,
          );
          [...new Set([...keys, ...records.filter(shouldPrune).map((r) => r.pubkey)])].forEach(
            (k) => store.delete(k),
          );
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  protected open(): Promise<IDBDatabase | null> {
    if (!this.db) this.db = openDatabase().catch((error: unknown) => noteOpenError(this, error));
    return this.db;
  }
}

export class RelayListStore extends BaseStore {
  onUpdate: (pubkey: string) => void = () => {};
  private mem = new Map<string, StoredRelayList>();

  get(pubkey: string): StoredRelayList | undefined {
    const rec = this.mem.get(pubkey);
    if (recordExpired(rec)) {
      this.mem.delete(pubkey);
      return undefined;
    }
    return rec;
  }

  async load(pubkey: string): Promise<StoredRelayList | undefined> {
    if (this.suspended) return undefined;
    const hit = this.get(pubkey);
    if (hit) return hit;
    const generation = this.generation;
    const db = await this.open();
    if (!db || generation !== this.generation) return this.get(pubkey);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction("lists", "readwrite");
        const store = tx.objectStore("lists");
        const req = store.get(pubkey);
        req.onsuccess = () => {
          if (generation !== this.generation) return resolve(this.get(pubkey));
          const raw = req.result as StoredRelayList | undefined;
          if (raw && recordExpired(raw)) {
            store.delete(pubkey);
            return resolve(this.get(pubkey));
          }
          const cur = this.get(pubkey);
          if (raw && isNewerReplaceable({ created_at: raw.createdAt, id: raw.eventId }, cur)) {
            this.mem.set(pubkey, { ...raw, expiresAt: validExpiresAt(raw.expiresAt) });
            trimMem(this.mem, (r) => r.fetchedAt).forEach((k) => store.delete(k));
          }
          resolve(this.get(pubkey));
        };
        req.onerror = () => resolve(this.get(pubkey));
      } catch {
        resolve(this.get(pubkey));
      }
    });
  }

  put(ev: NostrEvent) {
    if (this.suspended) return;
    if (ev.kind !== 10002) return;
    if (isExpiredAt(ev, Date.now() / 1000)) return;
    const memCur = this.get(ev.pubkey);
    const sameVersion = !!memCur && ev.id === memCur.eventId && ev.created_at === memCur.createdAt;
    if (!isNewerReplaceable(ev, memCur) && !sameVersion) return;
    const generation = this.generation;
    const rec = relayListFromEvent(ev, Date.now());
    this.mem.set(ev.pubkey, rec);
    const evicted = trimMem(this.mem, (r) => r.fetchedAt);
    void this.open().then((db) => {
      if (!db || generation !== this.generation || this.mem.get(ev.pubkey) !== rec) return;
      try {
        const store = db.transaction("lists", "readwrite").objectStore("lists");
        evicted.forEach((k) => store.delete(k));
        const get = store.get(ev.pubkey);
        get.onsuccess = () => {
          if (generation !== this.generation) return;
          const rawCur = get.result as StoredRelayList | undefined;
          const cur =
            rawCur && !recordExpired(rawCur)
              ? { ...rawCur, expiresAt: validExpiresAt(rawCur.expiresAt) }
              : undefined;
          const sameStored = !!cur && ev.id === cur.eventId && ev.created_at === cur.createdAt;
          if (isNewerReplaceable(ev, cur) || sameStored) {
            store.put(rec);
            pruneStoreInTx<StoredRelayList>(store, (r) => r.fetchedAt ?? 0, CACHE_RETENTION_MS);
          } else if (cur) {
            this.mem.set(ev.pubkey, cur);
            trimMem(this.mem, (r) => r.fetchedAt);
            this.onUpdate(ev.pubkey);
          }
        };
      } catch {}
    });
  }

  async clear() {
    this.beginClear();
    this.mem.clear();
    const db = await this.open();
    if (!db) return warnOpenError(this);
    await clearStores(db, ["lists"]).catch(warnClearFailure);
  }

  protected async prune(): Promise<void> {
    const cutoff = Date.now() - CACHE_RETENTION_MS;
    [...this.mem].forEach(([k, r]) => {
      if ((r.fetchedAt ?? 0) < cutoff || recordExpired(r)) this.mem.delete(k);
    });
    trimMem(this.mem, (r) => r.fetchedAt);
    await this.pruneStore<StoredRelayList>(
      "lists",
      (r) => r.fetchedAt ?? 0,
      CACHE_RETENTION_MS,
      recordExpired,
    );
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
  expiresAt?: number;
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
    expiresAt: expirationAt(ev),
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
    expiresAt: validExpiresAt(raw.expiresAt),
  };
}

export class ProfileStore extends BaseStore {
  private mem = new Map<string, StoredProfile>();
  private missMem = new Map<string, number>();
  onUpdate: (pubkey: string, p: Profile) => void = () => {};

  get(pubkey: string): StoredProfile | undefined {
    const rec = this.mem.get(pubkey);
    if (recordExpired(rec)) {
      this.mem.delete(pubkey);
      return undefined;
    }
    return rec;
  }

  async load(pubkey: string): Promise<StoredProfile | undefined> {
    if (this.suspended) return undefined;
    const hit = this.get(pubkey);
    if (hit) return hit;
    const generation = this.generation;
    const db = await this.open();
    if (!db || generation !== this.generation) return this.get(pubkey);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction("profiles", "readwrite");
        const store = tx.objectStore("profiles");
        const req = store.get(pubkey);
        req.onsuccess = () => {
          if (generation !== this.generation) return resolve(this.get(pubkey));
          const raw = req.result as Partial<StoredProfile> | undefined;
          if (!raw) return resolve(this.get(pubkey));
          const v = storedProfileFromRaw(pubkey, raw);
          if (recordExpired(v)) {
            store.delete(pubkey);
            return resolve(this.get(pubkey));
          }
          if (isNewerReplaceable({ created_at: v.createdAt, id: v.eventId }, this.get(pubkey))) {
            this.mem.set(pubkey, v);
            trimMem(this.mem, (r) => r.fetchedAt).forEach((k) => store.delete(k));
          }
          resolve(this.get(pubkey));
        };
        req.onerror = () => resolve(this.get(pubkey));
      } catch {
        resolve(this.get(pubkey));
      }
    });
  }

  put(ev: NostrEvent) {
    if (this.suspended) return;
    if (isExpiredAt(ev, Date.now() / 1000)) return;
    const rec = profileFromEvent(ev, Date.now());
    if (!rec) return;
    if (!isNewerReplaceable(ev, this.get(ev.pubkey))) return;
    const generation = this.generation;
    this.mem.set(ev.pubkey, rec);
    const evicted = trimMem(this.mem, (r) => r.fetchedAt);
    this.missMem.delete(ev.pubkey);
    this.onUpdate(ev.pubkey, rec);
    void this.open().then((db) => {
      if (!db || generation !== this.generation || this.mem.get(ev.pubkey) !== rec) return;
      try {
        const store = db.transaction("profiles", "readwrite").objectStore("profiles");
        evicted.forEach((k) => store.delete(k));
        const get = store.get(ev.pubkey);
        get.onsuccess = () => {
          if (generation !== this.generation) return;
          const raw = get.result as Partial<StoredProfile> | undefined;
          const storedCur = raw ? storedProfileFromRaw(ev.pubkey, raw) : undefined;
          const cur = storedCur && !recordExpired(storedCur) ? storedCur : undefined;
          if (isNewerReplaceable(ev, cur)) {
            store.put(rec);
            pruneStoreInTx<StoredProfile>(store, (r) => r.fetchedAt ?? 0, CACHE_RETENTION_MS);
          } else if (cur) {
            this.mem.set(ev.pubkey, cur);
            trimMem(this.mem, (r) => r.fetchedAt);
          }
        };
      } catch {}
      try {
        if (generation === this.generation)
          db.transaction("misses", "readwrite").objectStore("misses").delete(ev.pubkey);
      } catch {}
    });
  }

  async missAt(pubkey: string): Promise<number | undefined> {
    if (this.suspended) return undefined;
    const m = this.missMem.get(pubkey);
    if (m) return m;
    const generation = this.generation;
    const db = await this.open();
    if (!db || generation !== this.generation) return undefined;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction("misses", "readwrite");
        const store = tx.objectStore("misses");
        const req = store.get(pubkey);
        req.onsuccess = () => {
          if (generation !== this.generation) return resolve(undefined);
          const v = (req.result as { at: number } | undefined)?.at;
          if (v) {
            this.missMem.set(pubkey, v);
            trimMem(this.missMem, (value) => value).forEach((k) => store.delete(k));
          }
          resolve(v);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  async putMiss(pubkey: string) {
    if (this.suspended || this.get(pubkey)) return;
    const generation = this.generation;
    const at = Date.now();
    this.missMem.set(pubkey, at);
    const evicted = trimMem(this.missMem, (v) => v);
    const db = await this.open();
    if (!db || generation !== this.generation || this.get(pubkey)) return;
    try {
      const store = db.transaction("misses", "readwrite").objectStore("misses");
      evicted.forEach((k) => store.delete(k));
      store.put({ pubkey, at });
      pruneStoreInTx<{ pubkey: string; at: number }>(store, (r) => r.at ?? 0, MISS_TTL_MS);
    } catch {}
  }

  async clear() {
    this.beginClear();
    this.mem.clear();
    this.missMem.clear();
    const db = await this.open();
    if (!db) return warnOpenError(this);
    await clearStores(db, ["profiles", "misses"]).catch(warnClearFailure);
  }

  protected async prune(): Promise<void> {
    const cutoff = Date.now() - CACHE_RETENTION_MS;
    [...this.mem].forEach(([k, r]) => {
      if ((r.fetchedAt ?? 0) < cutoff || recordExpired(r)) this.mem.delete(k);
    });
    trimMem(this.mem, (r) => r.fetchedAt);
    const missCutoff = Date.now() - MISS_TTL_MS;
    [...this.missMem].forEach(([k, at]) => {
      if (at < missCutoff) this.missMem.delete(k);
    });
    trimMem(this.missMem, (v) => v);
    await Promise.all([
      this.pruneStore<StoredProfile>(
        "profiles",
        (r) => r.fetchedAt ?? 0,
        CACHE_RETENTION_MS,
        recordExpired,
      ),
      this.pruneStore<{ pubkey: string; at: number }>("misses", (r) => r.at ?? 0, MISS_TTL_MS),
    ]);
  }
}

function warnClearFailure(error: unknown) {
  console.warn("tentacle-viewer: failed to delete cached data", error);
}

const openErrors = new WeakMap<object, unknown>();

function noteOpenError(store: object, error: unknown): null {
  openErrors.set(store, error);
  return null;
}

function warnOpenError(store: object) {
  if (openErrors.has(store)) warnClearFailure(openErrors.get(store));
}

function failOpen(
  error: unknown,
  resolve: (db: IDBDatabase | null) => void,
  reject: (error: unknown) => void,
) {
  if (typeof indexedDB === "undefined") resolve(null);
  else reject(error);
}
