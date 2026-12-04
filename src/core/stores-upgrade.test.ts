import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";

import { DB_NAME, DB_VERSION } from "../constants";
import { ProfileStore } from "./stores";

function rawOpenWithStores(name: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("profiles", { keyPath: "pubkey" });
      db.createObjectStore("misses", { keyPath: "pubkey" });
      db.createObjectStore("lists", { keyPath: "pubkey" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

describe("openDatabase upgrade with existing stores", () => {
  it("keeps working when the stores already exist from an older version", async () => {
    const old = await rawOpenWithStores(DB_NAME, DB_VERSION - 1);
    await new Promise<void>((resolve, reject) => {
      const tx = old.transaction("profiles", "readwrite");
      tx.objectStore("profiles").put({
        pubkey: "up-a",
        name: "alice",
        createdAt: 100,
        eventId: "ev-a",
        fetchedAt: 1,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    old.close();
    const store = new ProfileStore();
    const got = await store.load("up-a");
    expect(got?.name).toBe("alice");
    await store.putMiss("up-miss");
    const fresh = new ProfileStore();
    expect(await fresh.missAt("up-miss")).toBeTypeOf("number");
  });
});
