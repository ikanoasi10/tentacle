import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ProfileStore,
  RelayListStore,
  authorRelaysForLines,
  cacheKeysToPrune,
  isNewerReplaceable,
  normalizedRelayUrls,
  profileFromEvent,
  relayListFromEvent,
  storedProfileFromRaw,
} from "./stores";

import { type NostrEvent } from "../types";
import { flush } from "../test-helpers";

describe("isNewerReplaceable (NIP-01 replaceable rule)", () => {
  it("accepts when nothing is stored", () => {
    expect(isNewerReplaceable({ created_at: 1, id: "b" }, undefined)).toBe(true);
  });

  it("accepts a strictly newer event and rejects an older one", () => {
    expect(isNewerReplaceable({ created_at: 2, id: "b" }, { createdAt: 1, eventId: "a" })).toBe(
      true,
    );
    expect(isNewerReplaceable({ created_at: 1, id: "b" }, { createdAt: 2, eventId: "a" })).toBe(
      false,
    );
  });

  it("breaks created_at ties by the lower event id", () => {
    expect(isNewerReplaceable({ created_at: 2, id: "a" }, { createdAt: 2, eventId: "b" })).toBe(
      true,
    );
    expect(isNewerReplaceable({ created_at: 2, id: "b" }, { createdAt: 2, eventId: "a" })).toBe(
      false,
    );
  });
});

describe("authorRelaysForLines", () => {
  const rec = (fetchedAt: number, relays = ["wss://w1.example.com"]) => ({
    pubkey: "pk",
    relays,
    createdAt: 100,
    eventId: "ev-l",
    fetchedAt,
  });
  const now = 1_700_000_000_000;
  const sevenDays = 7 * 24 * 3600 * 1000;

  it("returns the write relays of a list fetched within 7 days", () => {
    expect(authorRelaysForLines(rec(now), now)).toEqual(new Set(["wss://w1.example.com"]));
    expect(authorRelaysForLines(rec(now - sevenDays), now)).toEqual(
      new Set(["wss://w1.example.com"]),
    );
  });

  it("treats a list fetched more than 7 days ago as unknown", () => {
    expect(authorRelaysForLines(rec(now - sevenDays - 1), now)).toBeNull();
    expect(authorRelaysForLines(rec(0), now)).toBeNull();
  });

  it("treats a missing list or an unusable fetchedAt as unknown", () => {
    expect(authorRelaysForLines(undefined, now)).toBeNull();
    expect(authorRelaysForLines(rec(Number.NaN), now)).toBeNull();
    expect(authorRelaysForLines(rec(now + 1), now)).toBeNull();
    expect(authorRelaysForLines(rec(Number.POSITIVE_INFINITY), now)).toBeNull();
  });

  it("keeps a fresh empty list known, so every delivered edge is weak", () => {
    expect(authorRelaysForLines(rec(now, []), now)).toEqual(new Set());
  });
});

describe("profileFromEvent", () => {
  it("prefers display_name and falls back to name", () => {
    const base = { id: "e1", pubkey: "pk", created_at: 7, kind: 0, tags: [], sig: "" };
    expect(profileFromEvent({ ...base, content: '{"display_name":"D","name":"n"}' }, 99)).toEqual({
      pubkey: "pk",
      name: "D",
      picture: undefined,
      createdAt: 7,
      eventId: "e1",
      fetchedAt: 99,
    });
    expect(profileFromEvent({ ...base, content: '{"name":"n"}' }, 99)?.name).toBe("n");
  });

  it("returns null for unparseable content", () => {
    const ev = {
      id: "e1",
      pubkey: "pk",
      created_at: 7,
      kind: 0,
      tags: [],
      content: "nope",
      sig: "",
    };
    expect(profileFromEvent(ev, 99)).toBeNull();
  });

  it("keeps only http(s) picture URLs", () => {
    const base = { id: "e1", pubkey: "pk", created_at: 7, kind: 0, tags: [], sig: "" };
    const pic = (picture: unknown) =>
      profileFromEvent({ ...base, content: JSON.stringify({ picture }) }, 99)?.picture;
    expect(pic("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(pic("http://example.com/a.png")).toBe("http://example.com/a.png");
    expect(pic("javascript:alert(1)")).toBeUndefined();
    expect(pic("data:image/svg+xml,<svg/>")).toBeUndefined();
    expect(pic(42)).toBeUndefined();
  });

  it("ignores non-string names instead of throwing", () => {
    const base = { id: "e1", pubkey: "pk", created_at: 7, kind: 0, tags: [], sig: "" };
    expect(profileFromEvent({ ...base, content: '{"display_name":42,"name":"n"}' }, 99)?.name).toBe(
      "n",
    );
    expect(profileFromEvent({ ...base, content: '{"name":42}' }, 99)?.name).toBeUndefined();
  });
});

describe("storedProfileFromRaw", () => {
  it("fills defaults for missing fields", () => {
    expect(storedProfileFromRaw("pk", {})).toEqual({
      pubkey: "pk",
      name: undefined,
      picture: undefined,
      createdAt: 0,
      eventId: "",
      fetchedAt: 0,
    });
  });

  it("drops a non-http(s) picture from the cache", () => {
    expect(storedProfileFromRaw("pk", { picture: "javascript:alert(1)" }).picture).toBeUndefined();
    expect(storedProfileFromRaw("pk", { picture: "https://example.com/a.png" }).picture).toBe(
      "https://example.com/a.png",
    );
  });
});

describe("relayListFromEvent", () => {
  it("collects normalized write relays", () => {
    const ev = {
      id: "e2",
      pubkey: "pk",
      created_at: 3,
      kind: 10002,
      tags: [
        ["r", "wss://a.example", "write"],
        ["r", "wss://b.example", "read"],
        ["r", "wss://c.example"],
      ],
      content: "",
      sig: "",
    };
    expect(relayListFromEvent(ev, 42)).toEqual({
      pubkey: "pk",
      relays: ["wss://a.example", "wss://c.example"],
      createdAt: 3,
      eventId: "e2",
      fetchedAt: 42,
    });
  });
});

function profEv(id: string, createdAt: number, name: string): NostrEvent {
  return {
    id,
    pubkey: "pk",
    created_at: createdAt,
    kind: 0,
    tags: [],
    content: JSON.stringify({ name }),
    sig: "s",
  };
}

describe("ProfileStore replaceable updates", () => {
  it("keeps the newest profile regardless of arrival order", () => {
    const store = new ProfileStore();
    store.put(profEv("b", 200, "new"));
    store.put(profEv("a", 100, "old"));
    expect(store.get("pk")?.name).toBe("new");
    store.put(profEv("c", 300, "newer"));
    expect(store.get("pk")?.name).toBe("newer");
  });

  it("ignores an event whose content is not valid profile JSON", () => {
    const store = new ProfileStore();
    store.put({ ...profEv("a", 100, "x"), content: "not json" });
    expect(store.get("pk")).toBeUndefined();
  });
});

describe("ProfileStore name sanitization", () => {
  it("stores a profile name without control or bidi characters", () => {
    const store = new ProfileStore();
    store.put(profEv("a", 100, "a\nb\u202Ec"));
    expect(store.get("pk")?.name).toBe("abc");
  });

  it("falls back to name when display_name strips to nothing", () => {
    const store = new ProfileStore();
    store.put({
      id: "a",
      pubkey: "pk",
      created_at: 100,
      kind: 0,
      tags: [],
      content: JSON.stringify({ display_name: "\u202E\n", name: "clean" }),
      sig: "s",
    });
    expect(store.get("pk")?.name).toBe("clean");
  });
});

describe("isNewerReplaceable same-id tie", () => {
  it("rejects an event identical in created_at and id", () => {
    expect(isNewerReplaceable({ created_at: 2, id: "a" }, { createdAt: 2, eventId: "a" })).toBe(
      false,
    );
  });
});

describe("normalizedRelayUrls", () => {
  it("normalizes, dedupes and drops invalid entries", () => {
    expect(
      normalizedRelayUrls([
        "wss://a.example.com/",
        "wss://a.example.com",
        "b.example.com",
        "http://c.example.com",
        "",
      ]),
    ).toEqual(["wss://a.example.com", "wss://b.example.com"]);
  });
});

function profFor(pubkey: string, id: string, createdAt: number, name: string): NostrEvent {
  return {
    id,
    pubkey,
    created_at: createdAt,
    kind: 0,
    tags: [],
    content: JSON.stringify({ name }),
    sig: "s",
  };
}

describe("ProfileStore IndexedDB round-trip", () => {
  it("loads a stored profile from a fresh instance", async () => {
    const a = new ProfileStore();
    a.put(profFor("rt-a", "ev-a", 100, "alice"));
    await flush();
    const b = new ProfileStore();
    const got = await b.load("rt-a");
    expect(got?.name).toBe("alice");
    expect(got?.createdAt).toBe(100);
    expect(got?.eventId).toBe("ev-a");
  });

  it("does not let an older put overwrite a newer stored profile", async () => {
    const a = new ProfileStore();
    a.put(profFor("rt-old", "ev-new", 200, "newer"));
    await flush();
    const b = new ProfileStore();
    b.put(profFor("rt-old", "ev-old", 100, "older"));
    await vi.waitFor(() => expect(b.get("rt-old")?.name).toBe("newer"));
    const c = new ProfileStore();
    expect((await c.load("rt-old"))?.name).toBe("newer");
  });

  it("returns undefined for a pubkey that was never stored", async () => {
    const store = new ProfileStore();
    expect(await store.load("rt-none")).toBeUndefined();
    expect(await store.missAt("rt-none")).toBeUndefined();
  });

  it("loads a recorded miss from a fresh instance", async () => {
    const a = new ProfileStore();
    await a.putMiss("rt-miss");
    const b = new ProfileStore();
    const at = await b.missAt("rt-miss");
    expect(at).toBeTypeOf("number");
    expect(Math.abs((at as number) - Date.now())).toBeLessThan(10000);
  });

  it("does not record a miss for a pubkey that already has a profile", async () => {
    const a = new ProfileStore();
    a.put(profFor("rt-have", "ev-h", 100, "hana"));
    await a.putMiss("rt-have");
    expect(await a.missAt("rt-have")).toBeUndefined();
  });

  it("clears the miss record once a profile arrives", async () => {
    const a = new ProfileStore();
    await a.putMiss("rt-clear");
    a.put(profFor("rt-clear", "ev-c", 100, "carol"));
    await flush();
    const b = new ProfileStore();
    expect(await b.missAt("rt-clear")).toBeUndefined();
  });
});

function listEv(pubkey: string, id: string, createdAt: number, tags: string[][]): NostrEvent {
  return { id, pubkey, created_at: createdAt, kind: 10002, tags, content: "", sig: "s" };
}

describe("ProfileStore clear", () => {
  it("empties profiles and misses from memory and IndexedDB", async () => {
    const a = new ProfileStore();
    a.put(profFor("clr-p", "ev-clr", 100, "erin"));
    await a.putMiss("clr-m");
    await flush();
    await a.clear();
    await flush();
    expect(a.get("clr-p")).toBeUndefined();
    expect(await a.missAt("clr-m")).toBeUndefined();
    const b = new ProfileStore();
    expect(await b.load("clr-p")).toBeUndefined();
    expect(await b.missAt("clr-m")).toBeUndefined();
  });
});

describe("RelayListStore IndexedDB round-trip", () => {
  it("loads the write relays of a stored list from a fresh instance", async () => {
    const a = new RelayListStore();
    a.put(
      listEv("rt-list", "ev-l", 100, [
        ["r", "wss://w1.example.com"],
        ["r", "wss://w2.example.com", "write"],
        ["r", "wss://w3.example.com", "read"],
      ]),
    );
    await flush();
    const b = new RelayListStore();
    const got = await b.load("rt-list");
    expect(got?.relays).toEqual(["wss://w1.example.com", "wss://w2.example.com"]);
    expect(got?.createdAt).toBe(100);
    expect(got?.eventId).toBe("ev-l");
  });

  it("does not let an older put overwrite a newer stored list", async () => {
    const a = new RelayListStore();
    a.put(listEv("rt-old-list", "ev-new", 200, [["r", "wss://new.example.com"]]));
    await vi.waitFor(async () =>
      expect((await new RelayListStore().load("rt-old-list"))?.createdAt).toBe(200),
    );
    const b = new RelayListStore();
    b.put(listEv("rt-old-list", "ev-old", 100, [["r", "wss://old.example.com"]]));
    await vi.waitFor(() => expect(b.get("rt-old-list")?.relays).toEqual(["wss://new.example.com"]));
    const c = new RelayListStore();
    expect((await c.load("rt-old-list"))?.relays).toEqual(["wss://new.example.com"]);
  });

  it("refreshes fetchedAt when the same list version is fetched again", async () => {
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      const store = new RelayListStore();
      const ev = listEv("rt-refetch", "ev-l", 100, [["r", "wss://w1.example.com"]]);
      store.put(ev);
      await flush();
      const eightDays = 8 * 24 * 3600 * 1000;
      expect(authorRelaysForLines(store.get("rt-refetch"), start + eightDays)).toBeNull();
      nowSpy.mockReturnValue(start + eightDays);
      store.put(ev);
      expect(store.get("rt-refetch")?.fetchedAt).toBe(start + eightDays);
      expect(authorRelaysForLines(store.get("rt-refetch"), start + eightDays)).toEqual(
        new Set(["wss://w1.example.com"]),
      );
      await vi.waitFor(async () =>
        expect((await new RelayListStore().load("rt-refetch"))?.fetchedAt).toBe(start + eightDays),
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("does not refresh fetchedAt when an older list version arrives again", async () => {
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      const store = new RelayListStore();
      store.put(listEv("rt-older", "ev-new", 200, [["r", "wss://new.example.com"]]));
      await flush();
      nowSpy.mockReturnValue(start + 8 * 24 * 3600 * 1000);
      store.put(listEv("rt-older", "ev-old", 100, [["r", "wss://old.example.com"]]));
      expect(store.get("rt-older")?.fetchedAt).toBe(start);
      expect(store.get("rt-older")?.relays).toEqual(["wss://new.example.com"]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("does not treat a different version as the same version in memory", async () => {
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      const store = new RelayListStore();
      store.put(listEv("rt-version", "ev-a", 200, [["r", "wss://new.example.com"]]));
      await flush();
      nowSpy.mockReturnValue(start + 8 * 24 * 3600 * 1000);
      store.put(listEv("rt-version", "ev-a", 100, [["r", "wss://old.example.com"]]));
      expect(store.get("rt-version")?.fetchedAt).toBe(start);
      expect(store.get("rt-version")?.relays).toEqual(["wss://new.example.com"]);
      store.put(listEv("rt-version", "ev-b", 200, [["r", "wss://other.example.com"]]));
      expect(store.get("rt-version")?.fetchedAt).toBe(start);
      expect(store.get("rt-version")?.relays).toEqual(["wss://new.example.com"]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("refreshes the stored fetchedAt when a fresh instance refetches the same version", async () => {
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      const ev = listEv("rt-refetch-db", "ev-l", 100, [["r", "wss://w1.example.com"]]);
      new RelayListStore().put(ev);
      await vi.waitFor(async () =>
        expect((await new RelayListStore().load("rt-refetch-db"))?.fetchedAt).toBe(start),
      );
      const later = start + 8 * 24 * 3600 * 1000;
      nowSpy.mockReturnValue(later);
      const fresh = new RelayListStore();
      fresh.put(ev);
      await vi.waitFor(() => expect(fresh.get("rt-refetch-db")?.fetchedAt).toBe(later));
      await vi.waitFor(async () =>
        expect((await new RelayListStore().load("rt-refetch-db"))?.fetchedAt).toBe(later),
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("does not let a different version overwrite the stored list from a fresh instance", async () => {
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      new RelayListStore().put(
        listEv("rt-version-db", "ev-a", 200, [["r", "wss://new.example.com"]]),
      );
      await vi.waitFor(async () =>
        expect((await new RelayListStore().load("rt-version-db"))?.relays).toEqual([
          "wss://new.example.com",
        ]),
      );
      nowSpy.mockReturnValue(start + 8 * 24 * 3600 * 1000);
      const older = new RelayListStore();
      older.put(listEv("rt-version-db", "ev-a", 100, [["r", "wss://old.example.com"]]));
      await vi.waitFor(() =>
        expect(older.get("rt-version-db")?.relays).toEqual(["wss://new.example.com"]),
      );
      expect(older.get("rt-version-db")?.fetchedAt).toBe(start);
      const tieLoser = new RelayListStore();
      tieLoser.put(listEv("rt-version-db", "ev-b", 200, [["r", "wss://other.example.com"]]));
      await vi.waitFor(() =>
        expect(tieLoser.get("rt-version-db")?.relays).toEqual(["wss://new.example.com"]),
      );
      expect(tieLoser.get("rt-version-db")?.fetchedAt).toBe(start);
      expect((await new RelayListStore().load("rt-version-db"))?.fetchedAt).toBe(start);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("notifies when the stored list reverts a superseded put in memory", async () => {
    new RelayListStore().put(listEv("rt-revert", "ev-new", 200, [["r", "wss://new.example.com"]]));
    await vi.waitFor(async () =>
      expect((await new RelayListStore().load("rt-revert"))?.relays).toEqual([
        "wss://new.example.com",
      ]),
    );
    const fresh = new RelayListStore();
    const updates: string[] = [];
    fresh.onUpdate = (pubkey) => updates.push(pubkey);
    fresh.put(listEv("rt-revert", "ev-old", 100, [["r", "wss://old.example.com"]]));
    await vi.waitFor(() => expect(updates).toEqual(["rt-revert"]));
    expect(fresh.get("rt-revert")?.relays).toEqual(["wss://new.example.com"]);
  });

  it("ignores events that are not kind:10002", () => {
    const store = new RelayListStore();
    store.put({ ...listEv("rt-kind", "ev-k", 100, [["r", "wss://w1.example.com"]]), kind: 1 });
    expect(store.get("rt-kind")).toBeUndefined();
  });
});

describe("RelayListStore clear", () => {
  it("empties lists from memory and IndexedDB", async () => {
    const a = new RelayListStore();
    a.put(listEv("clr-l", "ev-cl", 100, [["r", "wss://w1.example.com"]]));
    await vi.waitFor(async () =>
      expect((await new RelayListStore().load("clr-l"))?.createdAt).toBe(100),
    );
    await a.clear();
    expect(a.get("clr-l")).toBeUndefined();
    await vi.waitFor(async () => expect(await new RelayListStore().load("clr-l")).toBeUndefined());
  });
});

describe("store ready", () => {
  async function expectReadyToWait(ready: () => Promise<void>) {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const req = {
      onupgradeneeded: null as (() => void) | null,
      onsuccess: null as (() => void) | null,
      onerror: null as (() => void) | null,
      result: null,
    };
    const original = globalThis.indexedDB;
    globalThis.indexedDB = {
      open: () => {
        void gate.then(() => req.onsuccess?.());
        return req;
      },
    } as unknown as IDBFactory;
    try {
      let settled = false;
      const p = ready().then(() => {
        settled = true;
      });
      await flush();
      expect(settled).toBe(false);
      release();
      await p;
      expect(settled).toBe(true);
    } finally {
      globalThis.indexedDB = original;
    }
  }

  it("ProfileStore.ready resolves only after the database opens", async () => {
    await expectReadyToWait(() => new ProfileStore().ready());
  });

  it("RelayListStore.ready resolves only after the database opens", async () => {
    await expectReadyToWait(() => new RelayListStore().ready());
  });
});
import { DB_NAME, DB_VERSION } from "../constants";

describe("stores mutation-gap coverage", () => {
  const realIDB = globalThis.indexedDB;

  afterEach(() => {
    globalThis.indexedDB = realIDB;
    vi.restoreAllMocks();
  });

  const tracked = <T>(p: Promise<T>) => {
    const state = { done: false };
    void p.then(
      () => {
        state.done = true;
      },
      () => {
        state.done = true;
      },
    );
    return state;
  };

  type Handler = (() => void) | null;
  type FakeOpenReq = {
    onupgradeneeded: Handler;
    onsuccess: Handler;
    onerror: Handler;
    result: unknown;
  };

  const failingDb = () => {
    globalThis.indexedDB = {
      open: () => {
        const req: FakeOpenReq = {
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          result: null,
        };
        queueMicrotask(() => req.onerror?.());
        return req;
      },
    } as unknown as IDBFactory;
  };

  const installDb = (db: unknown) => {
    globalThis.indexedDB = {
      open: () => {
        const req: FakeOpenReq = {
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          result: db,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    } as unknown as IDBFactory;
  };

  const errorGetDb = {
    transaction: () => ({
      objectStore: () => ({
        get: () => {
          const req = { onsuccess: null as Handler, onerror: null as Handler, result: undefined };
          queueMicrotask(() => req.onerror?.());
          return req;
        },
      }),
    }),
  };

  const throwingDb = {
    transaction: () => {
      throw new Error("no such store");
    },
  };

  const deleteRaw = (storeName: string, key: string) =>
    new Promise<void>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });

  it("resolves ready when the database open request fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    failingDb();
    const state = tracked(new ProfileStore().ready());
    await flush();
    expect(state.done).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it("resolves when opening the database throws", async () => {
    globalThis.indexedDB = {
      open: () => {
        throw new Error("denied");
      },
    } as unknown as IDBFactory;
    const store = new RelayListStore();
    const state = tracked(store.ready());
    await flush();
    expect(state.done).toBe(true);
    await expect(store.load("mg-throw")).resolves.toBeUndefined();
  });

  it("opens the database only once per store", async () => {
    let opens = 0;
    globalThis.indexedDB = {
      open: (...args: [string, number?]) => {
        opens++;
        return realIDB.open(...args);
      },
    } as unknown as IDBFactory;
    const store = new RelayListStore();
    store.put(listEv("mg-once", "ev-o", 100, [["r", "wss://w1.example.com"]]));
    expect(opens).toBe(1);
    await store.load("mg-once-other");
    expect(opens).toBe(1);
  });

  it("returns the in-memory list when the database is unavailable", async () => {
    failingDb();
    const store = new RelayListStore();
    store.put(listEv("mg-nodb", "ev-n", 100, [["r", "wss://w1.example.com"]]));
    const got = await store.load("mg-nodb");
    expect(got?.relays).toEqual(["wss://w1.example.com"]);
  });

  it("records profiles and lists in memory when the database is unavailable", async () => {
    failingDb();
    const lists = new RelayListStore();
    lists.put(listEv("mg-mem", "ev-m", 100, [["r", "wss://w1.example.com"]]));
    expect(lists.get("mg-mem")?.relays).toEqual(["wss://w1.example.com"]);
    const profiles = new ProfileStore();
    profiles.put(profFor("mg-mem", "ev-m", 100, "mia"));
    expect(profiles.get("mg-mem")?.name).toBe("mia");
  });

  it("resolves load to undefined when the database is unavailable", async () => {
    failingDb();
    await expect(new RelayListStore().load("mg-none")).resolves.toBeUndefined();
    await expect(new ProfileStore().load("mg-none")).resolves.toBeUndefined();
    await expect(new ProfileStore().missAt("mg-none")).resolves.toBeUndefined();
  });

  it("resolves putMiss when the database is unavailable", async () => {
    failingDb();
    await expect(new ProfileStore().putMiss("mg-pm")).resolves.toBeUndefined();
  });

  it("returns the in-memory miss when the database is unavailable", async () => {
    failingDb();
    const store = new ProfileStore();
    await store.putMiss("mg-miss");
    expect(await store.missAt("mg-miss")).toBeTypeOf("number");
  });

  it("caches lists loaded from the database", async () => {
    const a = new RelayListStore();
    a.put(listEv("mg-cache-l", "ev-cl", 100, [["r", "wss://w1.example.com"]]));
    await flush();
    const b = new RelayListStore();
    expect((await b.load("mg-cache-l"))?.relays).toEqual(["wss://w1.example.com"]);
    await deleteRaw("lists", "mg-cache-l");
    expect((await b.load("mg-cache-l"))?.relays).toEqual(["wss://w1.example.com"]);
  });

  it("caches profiles loaded from the database", async () => {
    const a = new ProfileStore();
    a.put(profFor("mg-cache-p", "ev-cp", 100, "pam"));
    await flush();
    const b = new ProfileStore();
    expect((await b.load("mg-cache-p"))?.name).toBe("pam");
    await deleteRaw("profiles", "mg-cache-p");
    expect((await b.load("mg-cache-p"))?.name).toBe("pam");
  });

  it("caches misses loaded from the database", async () => {
    const a = new ProfileStore();
    await a.putMiss("mg-cache-m");
    const b = new ProfileStore();
    const at = await b.missAt("mg-cache-m");
    expect(at).toBeTypeOf("number");
    await deleteRaw("misses", "mg-cache-m");
    expect(await b.missAt("mg-cache-m")).toBe(at);
  });

  it("resolves list load when the record request fails", async () => {
    installDb(errorGetDb);
    const state = tracked(new RelayListStore().load("mg-err"));
    await flush();
    expect(state.done).toBe(true);
  });

  it("resolves list load when the transaction cannot start", async () => {
    installDb(throwingDb);
    const state = tracked(new RelayListStore().load("mg-err2"));
    await flush();
    expect(state.done).toBe(true);
  });

  it("resolves profile load when the record request fails", async () => {
    installDb(errorGetDb);
    const state = tracked(new ProfileStore().load("mg-err3"));
    await flush();
    expect(state.done).toBe(true);
  });

  it("resolves missAt when the record request fails", async () => {
    installDb(errorGetDb);
    const state = tracked(new ProfileStore().missAt("mg-err4"));
    await flush();
    expect(state.done).toBe(true);
  });

  it("resolves missAt when the transaction cannot start", async () => {
    installDb(throwingDb);
    const state = tracked(new ProfileStore().missAt("mg-err5"));
    await flush();
    expect(state.done).toBe(true);
  });

  it("resolves profile load as undefined when the transaction cannot start", async () => {
    installDb(throwingDb);
    await expect(new ProfileStore().load("mg-err6")).resolves.toBeUndefined();
  });

  it("notifies onUpdate when a profile is stored", () => {
    const store = new ProfileStore();
    const seen: [string, string | undefined][] = [];
    store.onUpdate = (pubkey, p) => seen.push([pubkey, p.name]);
    store.put(profFor("mg-upd", "ev-u", 100, "uma"));
    expect(seen).toEqual([["mg-upd", "uma"]]);
  });

  it("clears the recorded miss once a profile arrives", async () => {
    const store = new ProfileStore();
    await store.putMiss("mg-clear");
    store.put(profFor("mg-clear", "ev-cm", 100, "cleo"));
    await flush();
    expect(await store.missAt("mg-clear")).toBeUndefined();
  });

  it("keeps a newer in-memory list when load resolves with an older stored one", async () => {
    const a = new RelayListStore();
    a.put(listEv("race-l-old", "ev-100", 100, [["r", "wss://old.example.com"]]));
    await vi.waitFor(async () =>
      expect((await new RelayListStore().load("race-l-old"))?.createdAt).toBe(100),
    );
    const b = new RelayListStore();
    const promise = b.load("race-l-old");
    b.put(listEv("race-l-old", "ev-200", 200, [["r", "wss://new.example.com"]]));
    await expect(promise).resolves.toMatchObject({ createdAt: 200 });
  });

  it("takes a newer stored list over an older in-memory put during load", async () => {
    const a = new RelayListStore();
    a.put(listEv("race-l-new", "ev-200", 200, [["r", "wss://new.example.com"]]));
    await vi.waitFor(async () =>
      expect((await new RelayListStore().load("race-l-new"))?.createdAt).toBe(200),
    );
    const b = new RelayListStore();
    const promise = b.load("race-l-new");
    b.put(listEv("race-l-new", "ev-100", 100, [["r", "wss://old.example.com"]]));
    await expect(promise).resolves.toMatchObject({ createdAt: 200 });
  });

  it("keeps a newer in-memory profile when load resolves with an older stored one", async () => {
    const a = new ProfileStore();
    a.put(profFor("race-p-old", "ev-100", 100, "old"));
    await vi.waitFor(async () =>
      expect((await new ProfileStore().load("race-p-old"))?.createdAt).toBe(100),
    );
    const b = new ProfileStore();
    const promise = b.load("race-p-old");
    b.put(profFor("race-p-old", "ev-200", 200, "new"));
    await expect(promise).resolves.toMatchObject({ createdAt: 200, name: "new" });
  });

  it("takes a newer stored profile over an older in-memory put during load", async () => {
    const a = new ProfileStore();
    a.put(profFor("race-p-new", "ev-200", 200, "new"));
    await vi.waitFor(async () =>
      expect((await new ProfileStore().load("race-p-new"))?.createdAt).toBe(200),
    );
    const b = new ProfileStore();
    const promise = b.load("race-p-new");
    b.put(profFor("race-p-new", "ev-100", 100, "old"));
    await expect(promise).resolves.toMatchObject({ createdAt: 200, name: "new" });
  });

  it("returns the in-memory profile when the database is unavailable", async () => {
    failingDb();
    const store = new ProfileStore();
    store.put(profFor("mg-nodb-p", "ev-np", 100, "nina"));
    const got = await store.load("mg-nodb-p");
    expect(got?.name).toBe("nina");
  });

  it("clears the lists store in a readwrite transaction", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls: unknown[][] = [];
    installDb({
      transaction: (...args: unknown[]) => {
        calls.push(["transaction", ...args]);
        const tx: { oncomplete?: () => void; objectStore: (name: string) => unknown } = {
          objectStore: (name: string) => {
            calls.push(["objectStore", name]);
            return {
              clear: () => {
                calls.push(["clear"]);
                queueMicrotask(() => tx.oncomplete?.());
              },
            };
          },
        };
        return tx;
      },
    });
    await new RelayListStore().clear();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    expect(calls).toEqual([
      ["transaction", ["lists"], "readwrite"],
      ["objectStore", "lists"],
      ["clear"],
    ]);
  });

  it("waits for the clear transaction to finish, fail, or abort", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const handler of ["oncomplete", "onerror", "onabort"] as const) {
      let tx: Record<string, unknown> = {};
      installDb({
        transaction: () => {
          tx = { objectStore: () => ({ clear: () => {} }) };
          return tx;
        },
      });
      const pending = new RelayListStore().clear();
      const state = tracked(pending);
      await flush();
      expect(state.done).toBe(false);
      (tx[handler] as () => void)();
      await pending;
      expect(state.done).toBe(true);
      expect(warn).toHaveBeenCalledTimes(handler === "oncomplete" ? 0 : 1);
      if (handler !== "oncomplete")
        expect(warn).toHaveBeenCalledWith(
          "tentacle-viewer: failed to delete cached data",
          undefined,
        );
      warn.mockClear();
    }
    warn.mockRestore();
  });

  it("waits for the profile clear transaction to finish", async () => {
    let tx: Record<string, unknown> = {};
    const names: string[] = [];
    installDb({
      transaction: (stores: string[]) => {
        names.push(...stores);
        tx = { objectStore: () => ({ clear: () => {} }) };
        return tx;
      },
    });
    const pending = new ProfileStore().clear();
    const state = tracked(pending);
    await flush();
    expect(names).toEqual(["profiles", "misses"]);
    expect(state.done).toBe(false);
    (tx.oncomplete as () => void)();
    await pending;
    expect(state.done).toBe(true);
  });

  it("resolves clear when the transaction cannot start", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    installDb({
      transaction: () => {
        throw new Error("no transaction");
      },
    });
    await expect(new RelayListStore().clear()).resolves.toBeUndefined();
    await expect(new ProfileStore().clear()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      "tentacle-viewer: failed to delete cached data",
      expect.objectContaining({ message: "no transaction" }),
    );
    warn.mockRestore();
  });

  it("keeps the profile memory cap when a stored newer profile returns after eviction", async () => {
    let targetReq: { onsuccess: Handler; result: unknown } | undefined;
    installDb({
      transaction: () => ({
        objectStore: () => ({
          get: (key: string) => {
            const req = {
              onsuccess: null as Handler,
              result:
                key === "a-target"
                  ? {
                      pubkey: "a-target",
                      name: "newer",
                      createdAt: 200,
                      eventId: "ev-new",
                      fetchedAt: 1,
                    }
                  : undefined,
            };
            if (key === "a-target") targetReq = req;
            return req;
          },
          delete: () => {},
          put: () => {},
        }),
      }),
    });
    const store = new ProfileStore();
    store.put(profFor("a-target", "ev-old", 100, "older"));
    await flush();
    expect(targetReq).toBeDefined();
    for (let i = 0; i < 1000; i++)
      store.put(profFor(`z-${String(i).padStart(4, "0")}`, `ev-${i}`, 100, `n${i}`));
    expect(store.get("a-target")).toBeUndefined();
    targetReq!.onsuccess?.();
    expect(store.get("a-target")).toBeUndefined();
    expect(store.get("z-0000")?.name).toBe("n0");
    expect(store.get("z-0999")?.name).toBe("n999");
  });

  it("keeps the relay list memory cap when a stored newer list returns after eviction", async () => {
    let targetReq: { onsuccess: Handler; result: unknown } | undefined;
    installDb({
      transaction: () => ({
        objectStore: () => ({
          get: (key: string) => {
            const req = {
              onsuccess: null as Handler,
              result:
                key === "a-target"
                  ? {
                      pubkey: "a-target",
                      relays: ["wss://newer.example.com"],
                      createdAt: 200,
                      eventId: "ev-new",
                      fetchedAt: 1,
                    }
                  : undefined,
            };
            if (key === "a-target") targetReq = req;
            return req;
          },
          delete: () => {},
          put: () => {},
        }),
      }),
    });
    const store = new RelayListStore();
    store.put(listEv("a-target", "ev-old", 100, [["r", "wss://older.example.com"]]));
    await flush();
    expect(targetReq).toBeDefined();
    for (let i = 0; i < 1000; i++)
      store.put(
        listEv(`z-${String(i).padStart(4, "0")}`, `ev-${i}`, 100, [["r", "wss://w.example.com"]]),
      );
    expect(store.get("a-target")).toBeUndefined();
    targetReq!.onsuccess?.();
    expect(store.get("a-target")).toBeUndefined();
    expect(store.get("z-0000")).toBeDefined();
    expect(store.get("z-0999")).toBeDefined();
  });

  it("warns when the database cannot be opened for clear, but not when it is absent", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    failingDb();
    await new RelayListStore().clear();
    await new ProfileStore().clear();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith("tentacle-viewer: failed to delete cached data", undefined);
    globalThis.indexedDB = {
      open: () => {
        throw new Error("denied");
      },
    } as unknown as IDBFactory;
    await new RelayListStore().clear();
    expect(warn).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledWith(
      "tentacle-viewer: failed to delete cached data",
      expect.objectContaining({ message: "denied" }),
    );
    globalThis.indexedDB = undefined as unknown as IDBFactory;
    await new RelayListStore().clear();
    await new ProfileStore().clear();
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });
});

describe("cacheKeysToPrune", () => {
  const entries = [
    { pubkey: "c", at: 30 },
    { pubkey: "a", at: 10 },
    { pubkey: "b", at: 20 },
    { pubkey: "d", at: 40 },
  ];

  it("prunes nothing when under the cap and nothing is expired", () => {
    expect(cacheKeysToPrune(entries, 4, 0)).toEqual([]);
    expect(cacheKeysToPrune(entries, 10, 10)).toEqual([]);
  });

  it("prunes entries older than the cutoff, keeping the boundary", () => {
    expect(cacheKeysToPrune(entries, 10, 20)).toEqual(["a"]);
    expect(cacheKeysToPrune(entries, 10, 41)).toEqual(["a", "b", "c", "d"]);
  });

  it("prunes the oldest beyond the cap", () => {
    expect(cacheKeysToPrune(entries, 2, 0)).toEqual(["a", "b"]);
    expect(cacheKeysToPrune(entries, 1, 0)).toEqual(["a", "b", "c"]);
  });

  it("counts expired entries before applying the cap to the rest", () => {
    expect(cacheKeysToPrune(entries, 2, 25)).toEqual(["a", "b"]);
    expect(cacheKeysToPrune(entries, 1, 25)).toEqual(["a", "b", "c"]);
  });

  it("breaks timestamp ties by pubkey", () => {
    const tied = [
      { pubkey: "b", at: 10 },
      { pubkey: "a", at: 10 },
      { pubkey: "c", at: 10 },
    ];
    expect(cacheKeysToPrune(tied, 1, 0)).toEqual(["a", "b"]);
  });
});

describe("store cache pruning on ready", () => {
  const seed = (storeName: string, records: object[]) =>
    new Promise<void>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(storeName, "readwrite");
        records.forEach((r) => tx.objectStore(storeName).put(r));
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });

  const count = (storeName: string) =>
    new Promise<number>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const get = db.transaction(storeName).objectStore(storeName).getAll();
        get.onsuccess = () => {
          db.close();
          resolve(get.result.length);
        };
      };
    });

  it("deletes expired profiles, misses, and relay lists, keeping fresh ones", async () => {
    const now = Date.now();
    const day = 24 * 3600 * 1000;
    await seed("profiles", [
      { pubkey: "prune-old", name: "old", createdAt: 1, eventId: "e1", fetchedAt: now - 31 * day },
      { pubkey: "prune-week", name: "week", createdAt: 1, eventId: "e2", fetchedAt: now - 7 * day },
    ]);
    await seed("misses", [
      { pubkey: "prune-miss-old", at: now - 7 * 3600 * 1000 },
      { pubkey: "prune-miss-new", at: now - 3600 * 1000 },
    ]);
    await seed("lists", [
      {
        pubkey: "prune-list-old",
        relays: [],
        createdAt: 1,
        eventId: "e3",
        fetchedAt: now - 31 * day,
      },
      {
        pubkey: "prune-list-week",
        relays: [],
        createdAt: 1,
        eventId: "e4",
        fetchedAt: now - 7 * day,
      },
    ]);
    const profiles = new ProfileStore();
    await profiles.ready();
    expect(await profiles.load("prune-old")).toBeUndefined();
    expect((await profiles.load("prune-week"))?.name).toBe("week");
    expect(await profiles.missAt("prune-miss-old")).toBeUndefined();
    expect(await profiles.missAt("prune-miss-new")).toBe(now - 3600 * 1000);
    const lists = new RelayListStore();
    await lists.ready();
    expect(await lists.load("prune-list-old")).toBeUndefined();
    expect(await lists.load("prune-list-week")).toBeDefined();
  });

  it("caps the stored profiles at 1000, dropping the oldest", async () => {
    const base = Date.now() - 3600 * 1000;
    await seed(
      "profiles",
      Array.from({ length: 1005 }, (_, i) => ({
        pubkey: `prune-cap-${i}`,
        name: `n${i}`,
        createdAt: 1,
        eventId: `e${i}`,
        fetchedAt: base + i * 10,
      })),
    );
    const profiles = new ProfileStore();
    await profiles.ready();
    expect(await count("profiles")).toBe(1000);
    expect(await profiles.load("prune-cap-0")).toBeUndefined();
    expect((await profiles.load("prune-cap-1004"))?.name).toBe("n1004");
  });
});

describe("ProfileStore in-memory cache cap", () => {
  it("keeps the newest 1000 profiles in memory", async () => {
    await new ProfileStore().clear();
    const store = new ProfileStore();
    const put = (i: number) =>
      store.put(profFor(`trim-${String(i).padStart(4, "0")}`, `ev-${i}`, 100, `n${i}`));
    Array.from({ length: 1000 }, (_, i) => put(i));
    expect(store.get("trim-0000")?.name).toBe("n0");
    put(1000);
    expect(store.get("trim-0000")).toBeUndefined();
    expect(store.get("trim-0001")?.name).toBe("n1");
    expect(store.get("trim-1000")?.name).toBe("n1000");
    await vi.waitFor(
      async () => expect(await new ProfileStore().load("trim-0000")).toBeUndefined(),
      { timeout: 15000 },
    );
  }, 20000);
});

describe("RelayListStore in-memory cache cap", () => {
  it("keeps the newest 1000 relay lists in memory", async () => {
    await new RelayListStore().clear();
    const store = new RelayListStore();
    const put = (i: number) =>
      store.put(
        listEv(`trim-list-${String(i).padStart(4, "0")}`, `ev-${i}`, 100, [
          ["r", "wss://w.example.com"],
        ]),
      );
    Array.from({ length: 1000 }, (_, i) => put(i));
    expect(store.get("trim-list-0000")).toBeDefined();
    put(1000);
    expect(store.get("trim-list-0000")).toBeUndefined();
    expect(store.get("trim-list-1000")).toBeDefined();
    await vi.waitFor(
      async () => expect(await new RelayListStore().load("trim-list-0000")).toBeUndefined(),
      { timeout: 15000 },
    );
  }, 20000);
});

describe("store clear generation and caps", () => {
  const realIDB = globalThis.indexedDB;
  afterEach(() => {
    globalThis.indexedDB = realIDB;
  });

  it("does not resurrect writes that began before clear", async () => {
    const profiles = new ProfileStore();
    profiles.put(profFor("gen-p", "ev-g", 100, "gina"));
    const miss = profiles.putMiss("gen-m");
    const lists = new RelayListStore();
    lists.put(listEv("gen-l", "ev-g", 100, [["r", "wss://w1.example.com"]]));
    await Promise.all([profiles.clear(), lists.clear(), miss]);
    await flush();
    expect(profiles.get("gen-p")).toBeUndefined();
    expect(await profiles.missAt("gen-m")).toBeUndefined();
    expect(lists.get("gen-l")).toBeUndefined();
    expect(await new ProfileStore().load("gen-p")).toBeUndefined();
    expect(await new RelayListStore().load("gen-l")).toBeUndefined();
  }, 20000);

  it("drops writes that arrive while suspended for clear", async () => {
    const profiles = new ProfileStore();
    const lists = new RelayListStore();
    profiles.suspend();
    lists.suspend();
    profiles.put(profFor("susp-p", "ev-s", 100, "sue"));
    await profiles.putMiss("susp-m");
    lists.put(listEv("susp-l", "ev-s", 100, [["r", "wss://w1.example.com"]]));
    expect(profiles.get("susp-p")).toBeUndefined();
    expect(await profiles.missAt("susp-m")).toBeUndefined();
    expect(lists.get("susp-l")).toBeUndefined();
    await Promise.all([profiles.clear(), lists.clear()]);
    profiles.resume();
    lists.resume();
    await flush();
    expect(profiles.get("susp-p")).toBeUndefined();
    expect(await profiles.missAt("susp-m")).toBeUndefined();
    expect(lists.get("susp-l")).toBeUndefined();
    expect(await new ProfileStore().load("susp-p")).toBeUndefined();
    expect(await new RelayListStore().load("susp-l")).toBeUndefined();
  }, 20000);

  it("counts nested suspends, ignores extra resumes, and serves nothing while suspended", async () => {
    const lists = new RelayListStore();
    lists.resume();
    lists.suspend();
    lists.put(listEv("susp-count-a", "ev-a", 100, [["r", "wss://w1.example.com"]]));
    expect(lists.get("susp-count-a")).toBeUndefined();
    lists.suspend();
    lists.resume();
    lists.put(listEv("susp-count-b", "ev-b", 100, [["r", "wss://w1.example.com"]]));
    expect(lists.get("susp-count-b")).toBeUndefined();
    lists.resume();
    lists.put(listEv("susp-count-c", "ev-c", 100, [["r", "wss://w1.example.com"]]));
    expect(lists.get("susp-count-c")?.createdAt).toBe(100);
    lists.suspend();
    expect(await lists.load("susp-count-c")).toBeUndefined();
    lists.resume();
    expect((await lists.load("susp-count-c"))?.createdAt).toBe(100);
  });

  it("does not resurrect a list load that began before clear", async () => {
    type Handler = (() => void) | null;
    let getReq: { onsuccess: Handler; onerror: Handler; result: unknown } | undefined;
    globalThis.indexedDB = {
      open: () => {
        const req = {
          onupgradeneeded: null as Handler,
          onsuccess: null as Handler,
          onerror: null as Handler,
          result: {
            transaction: () => {
              const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
                objectStore: () => ({
                  get: () => {
                    getReq = { onsuccess: null, onerror: null, result: undefined };
                    return getReq;
                  },
                  clear: () => queueMicrotask(() => tx.oncomplete?.()),
                }),
              };
              return tx;
            },
          },
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    } as unknown as IDBFactory;
    const lists = new RelayListStore();
    const pending = lists.load("gen-load");
    await flush();
    expect(getReq).toBeDefined();
    await lists.clear();
    if (!getReq) throw new Error("load did not reach the database");
    getReq.result = {
      pubkey: "gen-load",
      relays: ["wss://w1.example.com"],
      createdAt: 100,
      eventId: "ev-gen",
      fetchedAt: Date.now(),
    };
    getReq.onsuccess?.();
    await expect(pending).resolves.toBeUndefined();
    expect(lists.get("gen-load")).toBeUndefined();
  });

  it("caps misses in memory even without a database", async () => {
    globalThis.indexedDB = {
      open: () => {
        const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: null } as {
          onupgradeneeded: (() => void) | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          result: unknown;
        };
        queueMicrotask(() => req.onerror?.());
        return req;
      },
    } as unknown as IDBFactory;
    const store = new ProfileStore();
    for (let i = 0; i <= 1000; i++) await store.putMiss(`cap-miss-${String(i).padStart(4, "0")}`);
    expect(await store.missAt("cap-miss-0000")).toBeUndefined();
    expect(await store.missAt("cap-miss-0001")).toBeTypeOf("number");
    expect(await store.missAt("cap-miss-1000")).toBeTypeOf("number");
  });

  it("resolves ready when prune transactions abort, error, or throw", async () => {
    for (const handler of ["onabort", "onerror"] as const) {
      const txs: Record<string, unknown>[] = [];
      globalThis.indexedDB = {
        open: () => {
          const req = {
            onupgradeneeded: null,
            onsuccess: null as (() => void) | null,
            onerror: null,
            result: {
              transaction: () => {
                const tx: Record<string, unknown> = {
                  objectStore: () => ({
                    getAll: () => ({ onsuccess: null, onerror: null, result: [] }),
                  }),
                };
                txs.push(tx);
                return tx;
              },
            },
          };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      } as unknown as IDBFactory;
      let done = false;
      const pending = new ProfileStore().ready().then(() => {
        done = true;
      });
      await flush();
      expect(done).toBe(false);
      txs.forEach((tx) => (tx[handler] as () => void)());
      await pending;
      expect(done).toBe(true);
    }
    globalThis.indexedDB = {
      open: () => {
        const req = {
          onupgradeneeded: null,
          onsuccess: null as (() => void) | null,
          onerror: null,
          result: {
            transaction: () => {
              throw new Error("no tx");
            },
          },
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    } as unknown as IDBFactory;
    await expect(new ProfileStore().ready()).resolves.toBeUndefined();
    await expect(new RelayListStore().ready()).resolves.toBeUndefined();
  });

  it("caps the database on put, not only on ready", async () => {
    const base = Date.now() - 3600 * 1000;
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("profiles", "readwrite");
        tx.objectStore("profiles").clear();
        for (let i = 0; i < 1000; i++)
          tx.objectStore("profiles").put({
            pubkey: `put-cap-${i}`,
            name: `n${i}`,
            createdAt: 1,
            eventId: `e${i}`,
            fetchedAt: base + i * 10,
          });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
    const store = new ProfileStore();
    store.put(profFor("put-cap-new", "ev-new", 100, "new"));
    await vi.waitFor(async () => {
      const fresh = new ProfileStore();
      expect(await fresh.load("put-cap-0")).toBeUndefined();
      expect((await fresh.load("put-cap-new"))?.name).toBe("new");
    });
  }, 20000);

  it("drops expired records from memory and database on ready", async () => {
    const now = Date.now();
    const day = 24 * 3600 * 1000;
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(["profiles", "misses", "lists"], "readwrite");
        tx.objectStore("profiles").put({
          pubkey: "exp-p",
          name: "old",
          createdAt: 1,
          eventId: "e1",
          fetchedAt: now - 31 * day,
        });
        tx.objectStore("misses").put({ pubkey: "exp-m", at: now - 7 * 3600 * 1000 });
        tx.objectStore("lists").put({
          pubkey: "exp-l",
          relays: [],
          createdAt: 1,
          eventId: "e2",
          fetchedAt: now - 31 * day,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
    const profiles = new ProfileStore();
    expect((await profiles.load("exp-p"))?.name).toBe("old");
    expect(await profiles.missAt("exp-m")).toBeTypeOf("number");
    const lists = new RelayListStore();
    expect(await lists.load("exp-l")).toBeDefined();
    await Promise.all([profiles.ready(), lists.ready()]);
    expect(profiles.get("exp-p")).toBeUndefined();
    expect(await profiles.load("exp-p")).toBeUndefined();
    expect(await profiles.missAt("exp-m")).toBeUndefined();
    expect(lists.get("exp-l")).toBeUndefined();
    expect(await lists.load("exp-l")).toBeUndefined();
  });
});

describe("store eviction keys", () => {
  it("deletes no database record when the memory cache is under the cap", async () => {
    const sentinel = "Stryker was here!";
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("profiles", "readwrite");
        tx.objectStore("profiles").put({
          pubkey: sentinel,
          name: "sentinel",
          createdAt: 1,
          eventId: "e-sentinel",
          fetchedAt: Date.now(),
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
    const store = new ProfileStore();
    store.put(profFor("under-cap", "ev-under", 100, "uma"));
    await flush();
    expect((await new ProfileStore().load(sentinel))?.name).toBe("sentinel");
    expect((await new ProfileStore().load("under-cap"))?.name).toBe("uma");
  });
});

describe("store mutation churn coverage", () => {
  const realIDB = globalThis.indexedDB;
  const eventually = (fn: () => Promise<void>) => vi.waitFor(fn, { timeout: 25000, interval: 250 });
  afterEach(() => {
    globalThis.indexedDB = realIDB;
  });

  const seedRaw = (storeName: string, records: object[], clearFirst = false) =>
    new Promise<void>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        ["profiles", "misses", "lists"].forEach((name) => {
          if (!db.objectStoreNames.contains(name))
            db.createObjectStore(name, { keyPath: "pubkey" });
        });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(storeName, "readwrite");
        if (clearFirst) tx.objectStore(storeName).clear();
        records.forEach((r) => tx.objectStore(storeName).put(r));
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });

  const countRaw = (storeName: string) =>
    new Promise<number>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        ["profiles", "misses", "lists"].forEach((name) => {
          if (!db.objectStoreNames.contains(name))
            db.createObjectStore(name, { keyPath: "pubkey" });
        });
      };
      req.onsuccess = () => {
        const db = req.result;
        const get = db.transaction(storeName).objectStore(storeName).getAll();
        get.onsuccess = () => {
          db.close();
          resolve(get.result.length);
        };
      };
    });

  const deleteRaw = (storeName: string, key: string) =>
    new Promise<void>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        ["profiles", "misses", "lists"].forEach((name) => {
          if (!db.objectStoreNames.contains(name))
            db.createObjectStore(name, { keyPath: "pubkey" });
        });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });

  type Handler = (() => void) | null;
  type FakeReq = { onsuccess: Handler; onerror: Handler; result: unknown };
  const installFakeDb = (delayOpen = false) => {
    const calls: unknown[][] = [];
    const getReqs: { store: string; key: string; req: FakeReq }[] = [];
    let releaseOpen: () => void = () => {};
    const db = {
      transaction: (stores: string | string[]) => {
        const tx: { oncomplete?: () => void; objectStore: (name: string) => unknown } = {
          objectStore: (name: string) => ({
            get: (key: string) => {
              const req: FakeReq = { onsuccess: null, onerror: null, result: undefined };
              getReqs.push({ store: name, key, req });
              calls.push(["get", name, key]);
              return req;
            },
            put: (rec: { pubkey: string }) => calls.push(["put", name, rec.pubkey]),
            delete: (key: string) => calls.push(["delete", name, key]),
            clear: () => {
              calls.push(["clear", name]);
              queueMicrotask(() => tx.oncomplete?.());
            },
            count: () => ({ onsuccess: null, onerror: null, result: 0 }),
            getAll: () => ({ onsuccess: null, onerror: null, result: [] }),
          }),
        };
        calls.push(["transaction", stores]);
        return tx;
      },
    };
    globalThis.indexedDB = {
      open: () => {
        const req = {
          onupgradeneeded: null as Handler,
          onsuccess: null as Handler,
          onerror: null as Handler,
          result: db,
        };
        if (delayOpen) releaseOpen = () => req.onsuccess?.();
        else queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    } as unknown as IDBFactory;
    return { calls, getReqs, releaseOpen: () => releaseOpen() };
  };

  it("serves a cached relay list without waiting for the database to open", async () => {
    const fake = installFakeDb(true);
    const store = new RelayListStore();
    store.put(listEv("hit-list", "ev-hit-l", 100, [["r", "wss://w1.example.com"]]));
    let done = false;
    let relays: string[] | undefined;
    void store.load("hit-list").then((got) => {
      done = true;
      relays = got?.relays;
    });
    await flush();
    expect(done).toBe(true);
    expect(relays).toEqual(["wss://w1.example.com"]);
    fake.releaseOpen();
    await flush();
  });

  it("serves a cached profile without waiting for the database to open", async () => {
    const fake = installFakeDb(true);
    const store = new ProfileStore();
    store.put(profFor("hit-prof", "ev-hit-p", 100, "hana"));
    let done = false;
    let name: string | undefined;
    void store.load("hit-prof").then((got) => {
      done = true;
      name = got?.name;
    });
    await flush();
    expect(done).toBe(true);
    expect(name).toBe("hana");
    fake.releaseOpen();
    await flush();
  });

  it("serves no profile or miss while suspended and drops suspended misses", async () => {
    const store = new ProfileStore();
    store.put(profFor("susp-prof", "ev-sp", 100, "sue"));
    await store.putMiss("susp-miss");
    store.suspend();
    expect(await store.load("susp-prof")).toBeUndefined();
    expect(await store.missAt("susp-miss")).toBeUndefined();
    await store.putMiss("susp-miss-new");
    store.resume();
    expect((await store.load("susp-prof"))?.name).toBe("sue");
    expect(await store.missAt("susp-miss")).toBeTypeOf("number");
    expect(await store.missAt("susp-miss-new")).toBeUndefined();
    expect(await new ProfileStore().missAt("susp-miss-new")).toBeUndefined();
  });

  it("does not resurrect a profile load that began before clear", async () => {
    const fake = installFakeDb();
    const store = new ProfileStore();
    const pending = store.load("gen-prof");
    await flush();
    expect(fake.getReqs).toHaveLength(1);
    await store.clear();
    fake.getReqs[0].req.result = {
      pubkey: "gen-prof",
      name: "gina",
      createdAt: 100,
      eventId: "ev-gen",
      fetchedAt: Date.now(),
    };
    fake.getReqs[0].req.onsuccess?.();
    await expect(pending).resolves.toBeUndefined();
    expect(store.get("gen-prof")).toBeUndefined();
  });

  it("does not resurrect a miss lookup that began before clear", async () => {
    const fake = installFakeDb();
    const store = new ProfileStore();
    const pending = store.missAt("gen-miss");
    await flush();
    expect(fake.getReqs).toHaveLength(1);
    await store.clear();
    fake.getReqs[0].req.result = { pubkey: "gen-miss", at: 123 };
    fake.getReqs[0].req.onsuccess?.();
    await expect(pending).resolves.toBeUndefined();
  });

  it("writes nothing for a relay list put that began before clear", async () => {
    const fake = installFakeDb(true);
    const store = new RelayListStore();
    store.put(listEv("gen-put-list", "ev-gpl", 100, [["r", "wss://w1.example.com"]]));
    const clearing = store.clear();
    fake.releaseOpen();
    await clearing;
    await flush();
    expect(fake.calls.filter((c) => c[0] !== "transaction")).toEqual([["clear", "lists"]]);
  });

  it("writes nothing for a profile put that began before clear", async () => {
    const fake = installFakeDb(true);
    const store = new ProfileStore();
    store.put(profFor("gen-put-prof", "ev-gpp", 100, "gina"));
    const clearing = store.clear();
    fake.releaseOpen();
    await clearing;
    await flush();
    expect(fake.calls.filter((c) => c[0] !== "transaction")).toEqual([
      ["clear", "profiles"],
      ["clear", "misses"],
    ]);
  });

  it("writes nothing for a miss recorded before clear", async () => {
    const fake = installFakeDb(true);
    const store = new ProfileStore();
    const recording = store.putMiss("gen-put-miss");
    const clearing = store.clear();
    fake.releaseOpen();
    await Promise.all([recording, clearing]);
    await flush();
    expect(fake.calls.filter((c) => c[0] !== "transaction")).toEqual([
      ["clear", "profiles"],
      ["clear", "misses"],
    ]);
  });

  it("does not record a miss when the profile arrives while the miss is being written", async () => {
    const fake = installFakeDb(true);
    const store = new ProfileStore();
    const recording = store.putMiss("late-prof-miss");
    store.put(profFor("late-prof-miss", "ev-late", 100, "lena"));
    fake.releaseOpen();
    await recording;
    await flush();
    expect(store.get("late-prof-miss")?.name).toBe("lena");
    expect(fake.calls.filter((c) => c[0] === "put" && c[1] === "misses")).toEqual([]);
  });

  it("does not write a relay list whose database check finishes after clear", async () => {
    const fake = installFakeDb();
    const store = new RelayListStore();
    store.put(listEv("gen-cb-list", "ev-gcl", 100, [["r", "wss://w1.example.com"]]));
    await flush();
    expect(fake.getReqs).toHaveLength(1);
    await store.clear();
    fake.getReqs[0].req.onsuccess?.();
    await flush();
    expect(fake.calls.filter((c) => c[0] === "put")).toEqual([]);
  });

  it("does not write a profile whose database check finishes after clear", async () => {
    const fake = installFakeDb();
    const store = new ProfileStore();
    store.put(profFor("gen-cb-prof", "ev-gcp", 100, "gina"));
    await flush();
    expect(fake.getReqs).toHaveLength(1);
    await store.clear();
    fake.getReqs[0].req.onsuccess?.();
    await flush();
    expect(fake.calls.filter((c) => c[0] === "put")).toEqual([]);
  });

  it("keeps a fresh in-memory miss across ready when the database copy is gone", async () => {
    const store = new ProfileStore();
    await store.putMiss("ready-miss");
    await eventually(async () =>
      expect(await new ProfileStore().missAt("ready-miss")).toBeTypeOf("number"),
    );
    await deleteRaw("misses", "ready-miss");
    await store.ready();
    expect(await store.missAt("ready-miss")).toBeTypeOf("number");
  });

  it("deletes the evicted relay list from the database on load", async () => {
    await seedRaw("lists", [], true);
    const store = new RelayListStore();
    for (let i = 0; i < 1000; i++)
      store.put(
        listEv(`load-evict-l-${String(i).padStart(4, "0")}`, `ev-${i}`, 100, [
          ["r", "wss://w.example.com"],
        ]),
      );
    await eventually(async () =>
      expect(await new RelayListStore().load("load-evict-l-0000")).toBeDefined(),
    );
    await seedRaw("lists", [
      {
        pubkey: "load-evict-l-target",
        relays: ["wss://w.example.com"],
        createdAt: 100,
        eventId: "ev-target",
        fetchedAt: Date.now() + 60000,
      },
    ]);
    expect(await store.load("load-evict-l-target")).toBeDefined();
    expect(store.get("load-evict-l-0000")).toBeUndefined();
    await eventually(async () =>
      expect(await new RelayListStore().load("load-evict-l-0000")).toBeUndefined(),
    );
  }, 30000);

  it("deletes the evicted profile from the database on load", async () => {
    await seedRaw("profiles", [], true);
    const store = new ProfileStore();
    for (let i = 0; i < 1000; i++)
      store.put(profFor(`load-evict-p-${String(i).padStart(4, "0")}`, `ev-${i}`, 100, `n${i}`));
    await eventually(async () => expect(await countRaw("profiles")).toBe(1000));
    await seedRaw("profiles", [
      {
        pubkey: "load-evict-p-target",
        name: "target",
        createdAt: 100,
        eventId: "ev-target",
        fetchedAt: Date.now() + 60000,
      },
    ]);
    expect((await store.load("load-evict-p-target"))?.name).toBe("target");
    expect(store.get("load-evict-p-0000")).toBeUndefined();
    await eventually(async () =>
      expect(await new ProfileStore().load("load-evict-p-0000")).toBeUndefined(),
    );
  }, 30000);

  it("deletes the evicted miss from the database on lookup", async () => {
    await seedRaw("misses", [], true);
    const store = new ProfileStore();
    for (let i = 0; i < 1000; i++) void store.putMiss(`load-evict-m-${String(i).padStart(4, "0")}`);
    await eventually(async () =>
      expect(await new ProfileStore().missAt("load-evict-m-0000")).toBeTypeOf("number"),
    );
    await seedRaw("misses", [{ pubkey: "load-evict-m-target", at: Date.now() + 60000 }]);
    expect(await store.missAt("load-evict-m-target")).toBeTypeOf("number");
    await eventually(async () =>
      expect(await new ProfileStore().missAt("load-evict-m-0000")).toBeUndefined(),
    );
  }, 30000);

  it("deletes the evicted miss from the database on record", async () => {
    await seedRaw("misses", [], true);
    const store = new ProfileStore();
    for (let i = 0; i < 1000; i++) void store.putMiss(`put-evict-m-${String(i).padStart(4, "0")}`);
    await eventually(async () =>
      expect(await new ProfileStore().missAt("put-evict-m-0000")).toBeTypeOf("number"),
    );
    await store.putMiss("put-evict-m-new");
    await eventually(async () =>
      expect(await new ProfileStore().missAt("put-evict-m-0000")).toBeUndefined(),
    );
    expect(await new ProfileStore().missAt("put-evict-m-new")).toBeTypeOf("number");
  }, 30000);

  it("deletes the evicted relay list when a put exceeds the memory cap", async () => {
    const fake = installFakeDb();
    const store = new RelayListStore();
    for (let i = 0; i < 1000; i++)
      store.put(
        listEv(`fake-evict-l-${String(i).padStart(4, "0")}`, `ev-${i}`, 100, [
          ["r", "wss://w.example.com"],
        ]),
      );
    await flush();
    fake.calls.length = 0;
    store.put(listEv("fake-evict-l-new", "ev-new", 100, [["r", "wss://w.example.com"]]));
    await flush();
    expect(fake.calls).toContainEqual(["delete", "lists", "fake-evict-l-0000"]);
  });

  it("deletes the evicted profile when a put exceeds the memory cap", async () => {
    const fake = installFakeDb();
    const store = new ProfileStore();
    for (let i = 0; i < 1000; i++)
      store.put(profFor(`fake-evict-p-${String(i).padStart(4, "0")}`, `ev-${i}`, 100, `n${i}`));
    await flush();
    fake.calls.length = 0;
    store.put(profFor("fake-evict-p-new", "ev-new", 100, "new"));
    await flush();
    expect(fake.calls).toContainEqual(["delete", "profiles", "fake-evict-p-0000"]);
  });

  it("deletes the evicted miss when recording exceeds the memory cap", async () => {
    const fake = installFakeDb();
    const store = new ProfileStore();
    for (let i = 0; i < 1000; i++) void store.putMiss(`fake-evict-m-${String(i).padStart(4, "0")}`);
    await flush();
    fake.calls.length = 0;
    await store.putMiss("fake-evict-m-new");
    expect(fake.calls).toContainEqual(["delete", "misses", "fake-evict-m-0000"]);
  });

  it("prunes stored relay lists beyond the cap on put", async () => {
    const base = Date.now() - 3600 * 1000;
    await seedRaw(
      "lists",
      Array.from({ length: 1001 }, (_, i) => ({
        pubkey: `put-prune-l-${i}`,
        relays: [],
        createdAt: 1,
        eventId: `e${i}`,
        fetchedAt: base + i * 10,
      })),
      true,
    );
    const store = new RelayListStore();
    store.put(listEv("put-prune-l-new", "ev-new", 100, [["r", "wss://w.example.com"]]));
    await eventually(async () => expect(await countRaw("lists")).toBe(1000));
    expect(await new RelayListStore().load("put-prune-l-0")).toBeUndefined();
    expect(await new RelayListStore().load("put-prune-l-1000")).toBeDefined();
    expect(await new RelayListStore().load("put-prune-l-new")).toBeDefined();
  }, 30000);

  it("prunes stored misses beyond the cap on record", async () => {
    const base = Date.now() - 3600 * 1000;
    await seedRaw(
      "misses",
      Array.from({ length: 1001 }, (_, i) => ({ pubkey: `put-prune-m-${i}`, at: base + i * 10 })),
      true,
    );
    const store = new ProfileStore();
    await store.putMiss("put-prune-m-new");
    await eventually(async () => expect(await countRaw("misses")).toBe(1000));
    expect(await new ProfileStore().missAt("put-prune-m-0")).toBeUndefined();
    expect(await new ProfileStore().missAt("put-prune-m-1000")).toBeTypeOf("number");
    expect(await new ProfileStore().missAt("put-prune-m-new")).toBeTypeOf("number");
  }, 30000);
});

describe("store expiration (NIP-40)", () => {
  it("carries the earliest valid expiration into profile and relay-list records", () => {
    const tags = [
      ["expiration", "soon"],
      ["expiration", "3000"],
      ["expiration", "2000"],
    ];
    expect(
      profileFromEvent({ ...profFor("exp-record-p", "ev-p", 100, "alice"), tags }, 99)?.expiresAt,
    ).toBe(2000);
    expect(relayListFromEvent(listEv("exp-record-l", "ev-l", 100, tags), 99).expiresAt).toBe(2000);
    expect(storedProfileFromRaw("pk", { expiresAt: 2000 }).expiresAt).toBe(2000);
    expect(
      storedProfileFromRaw("pk", { expiresAt: "2000" as unknown as number }).expiresAt,
    ).toBeUndefined();
    expect(storedProfileFromRaw("pk", { expiresAt: -1 }).expiresAt).toBeUndefined();
    expect(storedProfileFromRaw("pk", { expiresAt: Infinity }).expiresAt).toBeUndefined();
  });

  it("does not load a cached profile or relay list after its expiration", async () => {
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      const expiration = String(Math.floor(start / 1000) + 60);
      const profiles = new ProfileStore();
      profiles.put({
        ...profFor("exp-cache-p", "ev-p", 100, "alice"),
        tags: [["expiration", expiration]],
      });
      const lists = new RelayListStore();
      lists.put(
        listEv("exp-cache-l", "ev-l", 100, [
          ["r", "wss://w1.example.com"],
          ["expiration", expiration],
        ]),
      );
      await flush();
      expect((await new ProfileStore().load("exp-cache-p"))?.name).toBe("alice");
      expect((await new RelayListStore().load("exp-cache-l"))?.relays).toEqual([
        "wss://w1.example.com",
      ]);
      nowSpy.mockReturnValue(start + 61000);
      expect(profiles.get("exp-cache-p")).toBeUndefined();
      expect(lists.get("exp-cache-l")).toBeUndefined();
      expect(await new ProfileStore().load("exp-cache-p")).toBeUndefined();
      expect(await new RelayListStore().load("exp-cache-l")).toBeUndefined();
      expect(await new ProfileStore().load("exp-cache-p")).toBeUndefined();
      expect(await new RelayListStore().load("exp-cache-l")).toBeUndefined();
      await profiles.putMiss("exp-cache-p");
      expect(await profiles.missAt("exp-cache-p")).toBe(start + 61000);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("does not store an already expired profile or relay list", async () => {
    const expiration = String(Math.floor(Date.now() / 1000) - 60);
    const profiles = new ProfileStore();
    profiles.put({
      ...profFor("exp-put-p", "ev-p", 100, "alice"),
      tags: [["expiration", expiration]],
    });
    const lists = new RelayListStore();
    lists.put(
      listEv("exp-put-l", "ev-l", 100, [
        ["r", "wss://w1.example.com"],
        ["expiration", expiration],
      ]),
    );
    await flush();
    expect(profiles.get("exp-put-p")).toBeUndefined();
    expect(lists.get("exp-put-l")).toBeUndefined();
    expect(await new ProfileStore().load("exp-put-p")).toBeUndefined();
    expect(await new RelayListStore().load("exp-put-l")).toBeUndefined();
  });

  it("does not let an expired newer stored record block an older live put", async () => {
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      const expiration = String(Math.floor(start / 1000) + 60);
      const profiles = new ProfileStore();
      profiles.put({
        ...profFor("exp-block-p", "ev-new", 200, "newer"),
        tags: [["expiration", expiration]],
      });
      const lists = new RelayListStore();
      lists.put(
        listEv("exp-block-l", "ev-new", 200, [
          ["r", "wss://new.example.com"],
          ["expiration", expiration],
        ]),
      );
      await flush();
      nowSpy.mockReturnValue(start + 61000);
      new ProfileStore().put(profFor("exp-block-p", "ev-old", 100, "older"));
      new RelayListStore().put(
        listEv("exp-block-l", "ev-old", 100, [["r", "wss://old.example.com"]]),
      );
      await vi.waitFor(async () =>
        expect((await new ProfileStore().load("exp-block-p"))?.name).toBe("older"),
      );
      await vi.waitFor(async () =>
        expect((await new RelayListStore().load("exp-block-l"))?.relays).toEqual([
          "wss://old.example.com",
        ]),
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("prunes expired profile and relay-list records on ready", async () => {
    const past = Math.floor(Date.now() / 1000) - 60;
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(["profiles", "lists"], "readwrite");
        tx.objectStore("profiles").put({
          pubkey: "exp-prune-p",
          name: "alice",
          createdAt: 100,
          eventId: "ev-p",
          fetchedAt: Date.now(),
          expiresAt: past,
        });
        tx.objectStore("lists").put({
          pubkey: "exp-prune-l",
          relays: ["wss://w1.example.com"],
          createdAt: 100,
          eventId: "ev-l",
          fetchedAt: Date.now(),
          expiresAt: past,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
    await Promise.all([new ProfileStore().ready(), new RelayListStore().ready()]);
    const raw = await new Promise<unknown[]>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(["profiles", "lists"], "readonly");
        const profileReq = tx.objectStore("profiles").get("exp-prune-p");
        const listReq = tx.objectStore("lists").get("exp-prune-l");
        tx.oncomplete = () => {
          db.close();
          resolve([profileReq.result, listReq.result]);
        };
      };
    });
    expect(raw).toEqual([undefined, undefined]);
  });
});

describe("store expiration mutation coverage", () => {
  it("keeps expiresAt 0 and expires exactly at expiresAt", async () => {
    expect(storedProfileFromRaw("pk", { expiresAt: 0 }).expiresAt).toBe(0);
    const startSec = Math.floor(Date.now() / 1000);
    const start = startSec * 1000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      const expiration = String(startSec + 60);
      const profiles = new ProfileStore();
      profiles.put({
        ...profFor("exp-boundary-p", "ev-p", 100, "alice"),
        tags: [["expiration", expiration]],
      });
      const lists = new RelayListStore();
      lists.put(
        listEv("exp-boundary-l", "ev-l", 100, [
          ["r", "wss://w1.example.com"],
          ["expiration", expiration],
        ]),
      );
      await flush();
      nowSpy.mockReturnValue(start + 59999);
      expect(profiles.get("exp-boundary-p")?.name).toBe("alice");
      expect(lists.get("exp-boundary-l")?.relays).toEqual(["wss://w1.example.com"]);
      nowSpy.mockReturnValue(start + 60000);
      expect(profiles.get("exp-boundary-p")).toBeUndefined();
      expect(lists.get("exp-boundary-l")).toBeUndefined();
      nowSpy.mockReturnValue(start);
      expect(profiles.get("exp-boundary-p")).toBeUndefined();
      expect(lists.get("exp-boundary-l")).toBeUndefined();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("does not let an expired newer put overwrite a live older record or clear a miss", async () => {
    const expiration = String(Math.floor(Date.now() / 1000) - 60);
    const profiles = new ProfileStore();
    const updates: string[] = [];
    profiles.onUpdate = (pubkey) => updates.push(pubkey);
    profiles.put(profFor("exp-overwrite-p", "ev-old", 100, "older"));
    const lists = new RelayListStore();
    lists.put(listEv("exp-overwrite-l", "ev-old", 100, [["r", "wss://old.example.com"]]));
    await profiles.putMiss("exp-miss-p");
    await flush();
    profiles.put({
      ...profFor("exp-overwrite-p", "ev-new", 200, "newer"),
      tags: [["expiration", expiration]],
    });
    lists.put(
      listEv("exp-overwrite-l", "ev-new", 200, [
        ["r", "wss://new.example.com"],
        ["expiration", expiration],
      ]),
    );
    profiles.put({
      ...profFor("exp-miss-p", "ev-new", 200, "newer"),
      tags: [["expiration", expiration]],
    });
    await flush();
    expect(updates).toEqual(["exp-overwrite-p"]);
    expect(profiles.get("exp-overwrite-p")?.name).toBe("older");
    expect(lists.get("exp-overwrite-l")?.relays).toEqual(["wss://old.example.com"]);
    expect((await new ProfileStore().load("exp-overwrite-p"))?.name).toBe("older");
    expect((await new RelayListStore().load("exp-overwrite-l"))?.relays).toEqual([
      "wss://old.example.com",
    ]);
    expect(await profiles.missAt("exp-miss-p")).toBeTypeOf("number");
  });

  it("keeps expiresAt on a relay list loaded or restored into memory", async () => {
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      const expiration = String(Math.floor(start / 1000) + 60);
      const a = new RelayListStore();
      a.put(
        listEv("exp-loaded-l", "ev-l", 100, [
          ["r", "wss://w1.example.com"],
          ["expiration", expiration],
        ]),
      );
      a.put(
        listEv("exp-restored-l", "ev-new", 200, [
          ["r", "wss://new.example.com"],
          ["expiration", expiration],
        ]),
      );
      await flush();
      const loaded = new RelayListStore();
      expect((await loaded.load("exp-loaded-l"))?.relays).toEqual(["wss://w1.example.com"]);
      const restored = new RelayListStore();
      restored.put(listEv("exp-restored-l", "ev-old", 100, [["r", "wss://old.example.com"]]));
      await vi.waitFor(() =>
        expect(restored.get("exp-restored-l")?.relays).toEqual(["wss://new.example.com"]),
      );
      nowSpy.mockReturnValue(start + 61000);
      expect(loaded.get("exp-loaded-l")).toBeUndefined();
      expect(restored.get("exp-restored-l")).toBeUndefined();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("lets putMiss and an older live put past an expired memory record without a prior get", async () => {
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      const expiration = String(Math.floor(start / 1000) + 60);
      const profiles = new ProfileStore();
      profiles.put({
        ...profFor("exp-mem-miss-p", "ev-new", 200, "newer"),
        tags: [["expiration", expiration]],
      });
      profiles.put({
        ...profFor("exp-mem-put-p", "ev-new", 200, "newer"),
        tags: [["expiration", expiration]],
      });
      const lists = new RelayListStore();
      lists.put(
        listEv("exp-mem-put-l", "ev-new", 200, [
          ["r", "wss://new.example.com"],
          ["expiration", expiration],
        ]),
      );
      await flush();
      nowSpy.mockReturnValue(start + 61000);
      await profiles.putMiss("exp-mem-miss-p");
      expect(await profiles.missAt("exp-mem-miss-p")).toBe(start + 61000);
      profiles.put(profFor("exp-mem-put-p", "ev-old", 100, "older"));
      lists.put(listEv("exp-mem-put-l", "ev-old", 100, [["r", "wss://old.example.com"]]));
      expect(profiles.get("exp-mem-put-p")?.name).toBe("older");
      expect(lists.get("exp-mem-put-l")?.relays).toEqual(["wss://old.example.com"]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("deletes expired raw records when load encounters them", async () => {
    const past = Math.floor(Date.now() / 1000) - 60;
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(["profiles", "lists"], "readwrite");
        tx.objectStore("profiles").put({
          pubkey: "exp-load-delete-p",
          name: "alice",
          createdAt: 100,
          eventId: "ev-p",
          fetchedAt: Date.now(),
          expiresAt: past,
        });
        tx.objectStore("lists").put({
          pubkey: "exp-load-delete-l",
          relays: ["wss://w1.example.com"],
          createdAt: 100,
          eventId: "ev-l",
          fetchedAt: Date.now(),
          expiresAt: past,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
    expect(await new ProfileStore().load("exp-load-delete-p")).toBeUndefined();
    expect(await new RelayListStore().load("exp-load-delete-l")).toBeUndefined();
    const raw = await new Promise<unknown[]>((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(["profiles", "lists"], "readonly");
        const profileReq = tx.objectStore("profiles").get("exp-load-delete-p");
        const listReq = tx.objectStore("lists").get("exp-load-delete-l");
        tx.oncomplete = () => {
          db.close();
          resolve([profileReq.result, listReq.result]);
        };
      };
    });
    expect(raw).toEqual([undefined, undefined]);
  });
});
