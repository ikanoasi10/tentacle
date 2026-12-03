import { DB_NAME, DB_VERSION } from "../constants";
import { normalizeRelayUrl, writeRelaysOf } from "./text";
import { type NostrEvent } from "../types";

export function normalizedRelayUrls(urls: string[]): string[] {
  return [...new Set(urls.map((u) => normalizeRelayUrl(u)).filter((u): u is string => !!u))];
}

export interface StoredRelayList {
  pubkey: string;
  relays: string[];
  createdAt: number;
  eventId: string;
  fetchedAt: number;
}

export class RelayListStore {
  private mem = new Map<string, StoredRelayList>();
  private db: Promise<IDBDatabase> | null = null;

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
    const rec: StoredRelayList = {
      pubkey: ev.pubkey,
      relays: normalizedRelayUrls(writeRelaysOf(ev)),
      createdAt: ev.created_at,
      eventId: ev.id,
      fetchedAt: Date.now(),
    };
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

  private open(): Promise<IDBDatabase | null> {
    if (!this.db) {
      this.db = new Promise((resolve) => {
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
          req.onerror = () => resolve(null as unknown as IDBDatabase);
        } catch {
          resolve(null as unknown as IDBDatabase);
        }
      });
    }
    return this.db;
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

export class ProfileStore {
  private mem = new Map<string, StoredProfile>();
  private missMem = new Map<string, number>();
  private db: Promise<IDBDatabase> | null = null;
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
        const v: StoredProfile = {
          pubkey,
          name: raw.name,
          picture: raw.picture,
          createdAt: raw.createdAt ?? 0,
          eventId: raw.eventId ?? "",
          fetchedAt: raw.fetchedAt ?? 0,
        };
        this.mem.set(pubkey, v);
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
    if (!isNewerProfile(ev, this.mem.get(ev.pubkey))) return;
    const rec: StoredProfile = {
      pubkey: ev.pubkey,
      name: parsed.display_name || parsed.name,
      picture: parsed.picture,
      createdAt: ev.created_at,
      eventId: ev.id,
      fetchedAt: Date.now(),
    };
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
      for (const store of ["profiles", "misses"] as const) {
        const ks = await new Promise<string[]>((resolve) => {
          try {
            const req = db.transaction(store).objectStore(store).getAllKeys();
            req.onsuccess = () => resolve((req.result as IDBValidKey[]).map(String));
            req.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        });
        for (const k of ks) keys.add(k);
      }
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
    for (const pk of pubkeys) this.missMem.delete(pk);
    const db = await this.open();
    if (!db) return;
    try {
      const store = db.transaction("misses", "readwrite").objectStore("misses");
      for (const pk of pubkeys) store.delete(pk);
    } catch {}
  }

  private open(): Promise<IDBDatabase | null> {
    if (!this.db) {
      this.db = new Promise((resolve) => {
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
          req.onerror = () => resolve(null as unknown as IDBDatabase);
        } catch {
          resolve(null as unknown as IDBDatabase);
        }
      });
    }
    return this.db;
  }
}
