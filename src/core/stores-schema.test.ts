import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";

import { DB_NAME, DB_VERSION } from "../constants";
import { ProfileStore } from "./stores";

function rawOpen(name: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

describe("openDatabase fresh install", () => {
  it("creates the profiles, misses and lists stores keyed by pubkey", async () => {
    const store = new ProfileStore();
    await store.putMiss("schema-miss");
    const db = await rawOpen(DB_NAME, DB_VERSION);
    expect([...db.objectStoreNames].sort()).toEqual(["lists", "misses", "profiles"]);
    for (const name of ["lists", "misses", "profiles"]) {
      expect(db.transaction(name).objectStore(name).keyPath).toBe("pubkey");
    }
    db.close();
  });
});
