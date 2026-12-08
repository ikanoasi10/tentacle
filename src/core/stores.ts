import { DB_NAME, DB_VERSION } from "../constants";
import { normalizeRelayUrl, sanitizeName, writeRelaysOf } from "./text";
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

abstract class BaseStore {
  private db: Promise<IDBDatabase | null> | null = null;

  async ready(): Promise<void> {
    await this.open();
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
          if (raw) this.mem.set(pubkey, raw);
          resolve(raw);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  put(ev: NostrEvent) {
    if (ev.kind !== 10002) return;
    if (!isNewerProfile(ev, this.mem.get(ev.pubkey))) return;
    const rec = relayListFromEvent(ev, Date.now());
    this.mem.set(ev.pubkey, rec);
    void this.open().then((db) => {
      if (!db) return;
      try {
        db.transaction("lists", "readwrite").objectStore("lists").put(rec);
      } catch {}
    });
  }

  async clear() {
    this.mem.clear();
    const db = await this.open();
    if (!db) return;
    try {
      db.transaction("lists", "readwrite").objectStore("lists").clear();
    } catch {}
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

export function isNewerProfile(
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
    picture: parsed.picture,
    createdAt: ev.created_at,
    eventId: ev.id,
    fetchedAt,
  };
}

export function storedProfileFromRaw(pubkey: string, raw: Partial<StoredProfile>): StoredProfile {
  return {
    pubkey,
    name: sanitizeName(raw.name),
    picture: raw.picture,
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
      const req = db.transaction("profiles").objectStore("profiles").get(pubkey);
      req.onsuccess = () => {
        const raw = req.result as Partial<StoredProfile> | undefined;
        if (!raw) return resolve(undefined);
        const v = storedProfileFromRaw(pubkey, raw);
        this.mem.set(pubkey, v);
        resolve(v);
      };
      req.onerror = () => resolve(undefined);
    });
  }

  put(ev: NostrEvent) {
    const rec = profileFromEvent(ev, Date.now());
    if (!rec) return;
    if (!isNewerProfile(ev, this.mem.get(ev.pubkey))) return;
    this.mem.set(ev.pubkey, rec);
    this.missMem.delete(ev.pubkey);
    this.onUpdate(ev.pubkey, rec);
    void this.open().then((db) => {
      if (!db) return;
      db.transaction("profiles", "readwrite").objectStore("profiles").put(rec);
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
    const db = await this.open();
    if (!db) return;
    try {
      db.transaction("misses", "readwrite").objectStore("misses").put({ pubkey, at });
    } catch {}
  }

  async allPubkeys(): Promise<string[]> {
    const keys = new Set<string>([...this.mem.keys(), ...this.missMem.keys()]);
    const db = await this.open();
    if (db) {
      const collect = async (names: readonly ("profiles" | "misses")[]): Promise<void> => {
        const [store, ...rest] = names;
        if (store === undefined) return;
        const ks = await new Promise<string[]>((resolve) => {
          try {
            const req = db.transaction(store).objectStore(store).getAllKeys();
            req.onsuccess = () => resolve((req.result as IDBValidKey[]).map(String));
            req.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        });
        ks.forEach((k) => keys.add(k));
        await collect(rest);
      };
      await collect(["profiles", "misses"]);
    }
    return [...keys];
  }

  async clear() {
    this.mem.clear();
    this.missMem.clear();
    const db = await this.open();
    if (!db) return;
    try {
      const tx = db.transaction(["profiles", "misses"], "readwrite");
      tx.objectStore("profiles").clear();
      tx.objectStore("misses").clear();
    } catch {}
  }

  async clearMisses(pubkeys: string[]) {
    pubkeys.forEach((pk) => this.missMem.delete(pk));
    const db = await this.open();
    if (!db) return;
    try {
      const store = db.transaction("misses", "readwrite").objectStore("misses");
      pubkeys.forEach((pk) => store.delete(pk));
    } catch {}
  }
}
