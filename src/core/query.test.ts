import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { hex64 } from "../test-helpers";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import {
  fetchContactsViaLookup,
  fetchProfilesViaOutbox,
  fetchRelayListViaLookup,
  oneShotQuery,
  oneShotQueryResult,
  runLimited,
} from "./query";
import { flush, sleep } from "../test-helpers";

class FakeWS {
  static OPEN = 1;
  static instances: FakeWS[] = [];
  readyState = 0;
  sent: unknown[][] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeWS.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as unknown[]);
  }
  closes = 0;
  close() {
    this.closes++;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  push(frame: unknown[]) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

beforeAll(() => {
  (globalThis as unknown as { window: unknown }).window = globalThis;
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
});

describe("fetchContactsViaLookup", () => {
  it("returns the newest kind:3 across the lookup relays", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const older = finalizeEvent(
      { kind: 3, created_at: 1000, tags: [["p", hex64("a")]], content: "" },
      sk,
    );
    const newer = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", hex64("b")]], content: "" },
      sk,
    );
    const promise = fetchContactsViaLookup(pk, ["wss://l1.example.com", "wss://l2.example.com"]);
    await flush();
    const [ws1, ws2] = FakeWS.instances;
    ws1.open();
    ws2.open();
    expect(ws1.sent[0]?.[2]).toEqual({ kinds: [3], authors: [pk] });
    ws1.push(["EVENT", "tentacle-oneshot", older]);
    ws1.push(["EOSE", "tentacle-oneshot"]);
    ws2.push(["EVENT", "tentacle-oneshot", newer]);
    ws2.push(["EOSE", "tentacle-oneshot"]);
    const ev = await promise;
    expect(ev?.id).toBe(newer.id);
  });

  it("ignores events from other authors and other kinds", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const mine = finalizeEvent({ kind: 3, created_at: 1000, tags: [], content: "" }, sk);
    const other = finalizeEvent(
      { kind: 3, created_at: 3000, tags: [], content: "" },
      generateSecretKey(),
    );
    const wrongKind = finalizeEvent({ kind: 10002, created_at: 4000, tags: [], content: "" }, sk);
    const promise = fetchContactsViaLookup(pk, ["wss://l1.example.com"]);
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", other]);
    ws.push(["EVENT", "tentacle-oneshot", wrongKind]);
    ws.push(["EVENT", "tentacle-oneshot", mine]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    expect((await promise)?.id).toBe(mine.id);
  });

  it("breaks a created_at tie toward the smaller id when it arrives last", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const evA = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", hex64("a")]], content: "" },
      sk,
    );
    const evB = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", hex64("b")]], content: "" },
      sk,
    );
    const [smaller, larger] = evA.id < evB.id ? [evA, evB] : [evB, evA];
    const promise = fetchContactsViaLookup(pk, ["wss://l1.example.com"]);
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", larger]);
    ws.push(["EVENT", "tentacle-oneshot", smaller]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    expect((await promise)?.id).toBe(smaller.id);
  });

  it("breaks a created_at tie toward the smaller id when it arrives first", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const evA = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", hex64("a")]], content: "" },
      sk,
    );
    const evB = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", hex64("b")]], content: "" },
      sk,
    );
    const [smaller, larger] = evA.id < evB.id ? [evA, evB] : [evB, evA];
    const promise = fetchContactsViaLookup(pk, ["wss://l1.example.com"]);
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", smaller]);
    ws.push(["EVENT", "tentacle-oneshot", larger]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    expect((await promise)?.id).toBe(smaller.id);
  });

  it("keeps the newest event even when an older event has a smaller id", async () => {
    FakeWS.instances = [];
    const sk = new Uint8Array(32).fill(7);
    const pk = getPublicKey(sk);
    const older = finalizeEvent(
      { kind: 3, created_at: 1000, tags: [["p", hex64("a")]], content: "" },
      sk,
    );
    const newer = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", hex64("a")]], content: "" },
      sk,
    );
    expect(older.id < newer.id).toBe(true);
    const promise = fetchContactsViaLookup(pk, ["wss://l1.example.com"]);
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", newer]);
    ws.push(["EVENT", "tentacle-oneshot", older]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    expect((await promise)?.id).toBe(newer.id);
  });

  it("resolves to null when the socket cannot be opened", async () => {
    class ThrowingWS {
      constructor() {
        throw new Error("bad url");
      }
    }
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = ThrowingWS;
    try {
      await expect(
        fetchRelayListViaLookup(hex64("c"), ["wss://l1.example.com"]),
      ).resolves.toBeNull();
    } finally {
      (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
    }
  });

  it("returns null when no relay has the event", async () => {
    FakeWS.instances = [];
    const promise = fetchRelayListViaLookup(hex64("c"), ["wss://l1.example.com"]);
    await flush();
    const [ws] = FakeWS.instances;
    ws.open();
    ws.push(["EOSE", "tentacle-oneshot"]);
    expect(await promise).toBeNull();
  });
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

const drain = async (p: Promise<unknown>) => {
  const state = tracked(p);
  for (let i = 0; i < 100 && !state.done; i++) {
    FakeWS.instances.forEach((ws) => {
      if (ws.readyState === 0) ws.open();
      ws.push(["EOSE", "tentacle-oneshot"]);
    });
    await sleep(5);
  }
};

type ListCache = Map<string, { relays: string[]; fresh: boolean }>;

const cacheOf = (entries: [string, string[]][]): ListCache =>
  new Map(entries.map(([pk, relays]) => [pk, { relays, fresh: true }]));

describe("one-shot query behaviour", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const startContacts = () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const ev = finalizeEvent(
      { kind: 3, created_at: 1000, tags: [["p", hex64("a")]], content: "" },
      sk,
    );
    const promise = fetchContactsViaLookup(pk, ["wss://l1.example.com"]);
    return { promise, ev, ws: () => FakeWS.instances[0] };
  };

  it("closes the socket exactly once when the query finishes", async () => {
    const { promise, ev, ws } = startContacts();
    await flush();
    ws().open();
    ws().push(["EVENT", "tentacle-oneshot", ev]);
    ws().push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toEqual(ev);
    expect(ws().closes).toBe(1);
    ws().onclose?.();
    expect(ws().closes).toBe(1);
  });

  it("clears the timeout when the query finishes early", async () => {
    vi.useFakeTimers();
    FakeWS.instances = [];
    const promise = fetchRelayListViaLookup(hex64("c"), ["wss://l1.example.com"]);
    const ws = FakeWS.instances[0];
    ws.open();
    expect(vi.getTimerCount()).toBe(1);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sends its request under the tentacle-oneshot subscription id", async () => {
    const { promise, ws } = startContacts();
    await flush();
    ws().open();
    expect(ws().sent[0][0]).toBe("REQ");
    expect(ws().sent[0][1]).toBe("tentacle-oneshot");
    ws().push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toBeNull();
  });

  it("ignores messages that are not arrays", async () => {
    const { promise, ev, ws } = startContacts();
    await flush();
    ws().open();
    ws().onmessage?.({
      data: JSON.stringify({ 0: "EVENT", 1: "tentacle-oneshot", 2: ev }),
    });
    ws().push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toBeNull();
  });

  it("finishes on an EOSE frame that carries extra fields", async () => {
    const { promise, ev, ws } = startContacts();
    const state = tracked(promise);
    await flush();
    ws().open();
    ws().push(["EVENT", "tentacle-oneshot", ev]);
    ws().push(["EOSE", "tentacle-oneshot", { note: "extra" }]);
    await flush();
    expect(state.done).toBe(true);
    await expect(promise).resolves.toEqual(ev);
  });

  it("drops events whose signature does not verify", async () => {
    const { promise, ws } = startContacts();
    await flush();
    ws().open();
    ws().push([
      "EVENT",
      "tentacle-oneshot",
      {
        id: hex64("0"),
        pubkey: hex64("c"),
        kind: 3,
        created_at: 100,
        tags: [],
        content: "",
        sig: "0".repeat(128),
      },
    ]);
    ws().push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toBeNull();
  });

  it("finishes when the relay closes the subscription", async () => {
    const { promise, ev, ws } = startContacts();
    const state = tracked(promise);
    await flush();
    ws().open();
    ws().push(["EVENT", "tentacle-oneshot", ev]);
    ws().push(["CLOSED", "tentacle-oneshot", "restricted: nope"]);
    await flush();
    expect(state.done).toBe(true);
    await expect(promise).resolves.toEqual(ev);
  });

  it("ignores NOTICE frames", async () => {
    const { promise, ev, ws } = startContacts();
    const state = tracked(promise);
    await flush();
    ws().open();
    ws().push(["EVENT", "tentacle-oneshot", ev]);
    ws().push(["NOTICE", "hello"]);
    await flush();
    expect(state.done).toBe(false);
    ws().push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toEqual(ev);
  });

  it("resolves when the socket errors", async () => {
    const { promise, ws } = startContacts();
    const state = tracked(promise);
    await flush();
    ws().open();
    ws().onerror?.();
    await flush();
    expect(state.done).toBe(true);
    await expect(promise).resolves.toBeNull();
  });

  it("resolves when the socket closes", async () => {
    const { promise, ws } = startContacts();
    const state = tracked(promise);
    await flush();
    ws().open();
    ws().onclose?.();
    await flush();
    expect(state.done).toBe(true);
    await expect(promise).resolves.toBeNull();
  });
});

describe("fetchProfilesViaOutbox", () => {
  const listEvent = (sk: Uint8Array, createdAt: number, relays: string[]) =>
    finalizeEvent(
      {
        kind: 10002,
        created_at: createdAt,
        tags: relays.map((url) => ["r", url]),
        content: "",
      },
      sk,
    );

  it("runs at most the configured number of bootstrap queries at once", async () => {
    FakeWS.instances = [];
    const urls = Array.from({ length: 10 }, (_, i) => `wss://b${i + 1}.example.com`);
    const promise = fetchProfilesViaOutbox(urls, ["pk-x"], () => {});
    await flush();
    expect(FakeWS.instances).toHaveLength(8);
    await drain(promise);
    await expect(promise).resolves.toEqual({ lists: 0, profiles: 0 });
  });

  it("waits for the last bootstrap relay before finishing", async () => {
    FakeWS.instances = [];
    const urls = Array.from({ length: 9 }, (_, i) => `wss://b${i + 1}.example.com`);
    const promise = fetchProfilesViaOutbox(urls, ["pk-x"], () => {});
    const state = tracked(promise);
    await flush();
    expect(FakeWS.instances).toHaveLength(8);
    FakeWS.instances.forEach((ws) => ws.open());
    FakeWS.instances[0].push(["EOSE", "tentacle-oneshot"]);
    await flush();
    expect(FakeWS.instances).toHaveLength(9);
    FakeWS.instances.slice(1, 8).forEach((ws) => ws.push(["EOSE", "tentacle-oneshot"]));
    await flush();
    expect(state.done).toBe(false);
    await drain(promise);
    await expect(promise).resolves.toEqual({ lists: 0, profiles: 0 });
  });

  it("ignores events that are not relay lists during the list phase", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const prof = finalizeEvent({ kind: 0, created_at: 100, tags: [], content: "{}" }, sk);
    const seen: string[] = [];
    const promise = fetchProfilesViaOutbox(
      ["wss://b.example.com"],
      [pk],
      () => {},
      undefined,
      (ev) => seen.push(ev.id),
    );
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", prof]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    const result = await promise;
    expect(seen).toEqual([]);
    expect(result.lists).toBe(0);
  });

  it("keeps the newer relay list when an older one arrives later", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const older = listEvent(sk, 1000, ["wss://old.example.com"]);
    const newer = listEvent(sk, 2000, ["wss://new.example.com"]);
    const seen: string[] = [];
    const promise = fetchProfilesViaOutbox(
      ["wss://b1.example.com", "wss://b2.example.com"],
      [pk],
      () => {},
      undefined,
      (ev) => seen.push(ev.id),
    );
    await flush();
    const [ws1, ws2] = FakeWS.instances;
    ws1.open();
    ws1.push(["EVENT", "tentacle-oneshot", newer]);
    ws1.push(["EOSE", "tentacle-oneshot"]);
    await flush();
    ws2.open();
    ws2.push(["EVENT", "tentacle-oneshot", older]);
    ws2.push(["EOSE", "tentacle-oneshot"]);
    await drain(promise);
    const result = await promise;
    expect(seen).toEqual([newer.id]);
    expect(result.lists).toBe(1);
  });

  it("replaces an older relay list when a newer one arrives later", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const older = listEvent(sk, 1000, ["wss://old.example.com"]);
    const newer = listEvent(sk, 2000, ["wss://new.example.com"]);
    const seen: string[] = [];
    const promise = fetchProfilesViaOutbox(
      ["wss://b1.example.com", "wss://b2.example.com"],
      [pk],
      () => {},
      undefined,
      (ev) => seen.push(ev.id),
    );
    await flush();
    const [ws1, ws2] = FakeWS.instances;
    ws1.open();
    ws1.push(["EVENT", "tentacle-oneshot", older]);
    ws1.push(["EOSE", "tentacle-oneshot"]);
    await flush();
    ws2.open();
    ws2.push(["EVENT", "tentacle-oneshot", newer]);
    ws2.push(["EOSE", "tentacle-oneshot"]);
    await drain(promise);
    const result = await promise;
    expect(seen).toEqual([newer.id]);
    expect(result.lists).toBe(1);
  });

  it("does not use a fetched list that names no write relays", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const empty = listEvent(sk, 1000, []);
    const promise = fetchProfilesViaOutbox(["wss://b.example.com"], [pk], () => {});
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", empty]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    const result = await promise;
    expect(result.lists).toBe(0);
    expect(FakeWS.instances).toHaveLength(1);
  });

  it("works when no cached lists are given", async () => {
    FakeWS.instances = [];
    const promise = fetchProfilesViaOutbox(["wss://b.example.com"], ["pk-x"], () => {});
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toEqual({ lists: 0, profiles: 0 });
  });

  it("ignores a cached list with no relays when the fetch finds nothing", async () => {
    FakeWS.instances = [];
    const cache: ListCache = new Map([["pk-x", { relays: [], fresh: false }]]);
    const promise = fetchProfilesViaOutbox(["wss://b.example.com"], ["pk-x"], () => {}, cache);
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EOSE", "tentacle-oneshot"]);
    const result = await promise;
    expect(result.lists).toBe(0);
  });

  it("tolerates a cache miss for an author", async () => {
    FakeWS.instances = [];
    const cache: ListCache = new Map();
    const promise = fetchProfilesViaOutbox(["wss://b.example.com"], ["pk-x"], () => {}, cache);
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toEqual({ lists: 0, profiles: 0 });
  });

  it("does not connect to local relays named in a cached author list", async () => {
    FakeWS.instances = [];
    const cache = cacheOf([
      [
        "pk-1",
        [
          "ws://127.0.0.1:7777",
          "ws://192.168.1.1:7777",
          "wss://relay.local",
          "wss://public.example.com",
        ],
      ],
    ]);
    const promise = fetchProfilesViaOutbox([], ["pk-1"], () => {}, cache);
    await drain(promise);
    await promise;
    expect(FakeWS.instances.map((ws) => ws.url)).toEqual(["wss://public.example.com"]);
  });

  it("does not connect to local relays named in a fetched author list", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const list = listEvent(sk, 1000, ["ws://localhost:7777", "wss://public.example.com"]);
    const promise = fetchProfilesViaOutbox(["wss://b.example.com"], [pk], () => {});
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", list]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await drain(promise);
    await promise;
    expect(FakeWS.instances.map((w) => w.url)).toEqual([
      "wss://b.example.com",
      "wss://public.example.com",
    ]);
  });

  it("still connects to a local bootstrap relay the user chose", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const list = listEvent(sk, 1000, ["wss://public.example.com"]);
    const promise = fetchProfilesViaOutbox(["ws://127.0.0.1:7777"], [pk], () => {});
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", list]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await drain(promise);
    await promise;
    expect(FakeWS.instances.map((w) => w.url)).toEqual([
      "ws://127.0.0.1:7777",
      "wss://public.example.com",
    ]);
  });

  it("asks a relay only for the authors that named it", async () => {
    FakeWS.instances = [];
    const cache = cacheOf([["pk-1", ["wss://a.example.com"]]]);
    const promise = fetchProfilesViaOutbox([], ["pk-1"], () => {}, cache);
    await drain(promise);
    await promise;
    const reqs = FakeWS.instances.flatMap((ws) => ws.sent).filter((m) => m[0] === "REQ");
    expect(reqs).toHaveLength(1);
    expect((reqs[0][2] as { authors: string[] }).authors).toEqual(["pk-1"]);
  });

  it("does not ask a relay twice for the same author when its list repeats the relay", async () => {
    FakeWS.instances = [];
    const cache = cacheOf([["pk-1", ["wss://a.example.com", "wss://a.example.com"]]]);
    const promise = fetchProfilesViaOutbox([], ["pk-1"], () => {}, cache);
    await drain(promise);
    await promise;
    const reqs = FakeWS.instances.flatMap((ws) => ws.sent).filter((m) => m[0] === "REQ");
    expect(reqs).toHaveLength(1);
    expect((reqs[0][2] as { authors: string[] }).authors).toEqual(["pk-1"]);
  });

  it("queries only the busiest relays up to the cap, busiest first", async () => {
    FakeWS.instances = [];
    const smallPks = Array.from({ length: 30 }, (_, i) => `small-${i + 1}`);
    const bigPks = ["big-1", "big-2"];
    const cache = cacheOf([
      ...smallPks.map((pk, i) => [pk, [`wss://s${i + 1}.example.com`]] as [string, string[]]),
      ...bigPks.map((pk) => [pk, ["wss://big.example.com"]] as [string, string[]]),
    ]);
    const promise = fetchProfilesViaOutbox([], [...smallPks, ...bigPks], () => {}, cache);
    await drain(promise);
    const result = await promise;
    expect(result.lists).toBe(32);
    const urls = FakeWS.instances
      .filter((ws) => ws.sent.some((m) => m[0] === "REQ"))
      .map((ws) => ws.url);
    expect(new Set(urls).size).toBe(30);
    expect(urls[0]).toBe("wss://big.example.com");
    expect(urls).not.toContain("wss://s30.example.com");
  });

  it("splits a relay's authors into chunks of 250", async () => {
    FakeWS.instances = [];
    const pks = Array.from({ length: 251 }, (_, i) => `pk-${i}`);
    const cache = cacheOf(pks.map((pk) => [pk, ["wss://a.example.com"]]));
    const promise = fetchProfilesViaOutbox([], pks, () => {}, cache);
    await drain(promise);
    await promise;
    const reqs = FakeWS.instances.flatMap((ws) => ws.sent).filter((m) => m[0] === "REQ");
    expect(reqs).toHaveLength(2);
    const authorsOf = (m: unknown[]) => (m[2] as { authors: string[] }).authors;
    expect(authorsOf(reqs[0])).toHaveLength(250);
    expect(authorsOf(reqs[0])[0]).toBe("pk-0");
    expect(authorsOf(reqs[1])).toEqual(["pk-250"]);
  });

  it("ignores events that are not profiles during the profile phase", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const note = finalizeEvent({ kind: 1, created_at: 100, tags: [], content: "hi" }, sk);
    const seen: string[] = [];
    const cache = cacheOf([["pk-1", ["wss://a.example.com"]]]);
    const promise = fetchProfilesViaOutbox([], ["pk-1"], (ev) => seen.push(ev.id), cache);
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", note]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    const result = await promise;
    expect(seen).toEqual([]);
    expect(result.profiles).toBe(0);
  });

  it("ignores wrong-kind and wrong-author events during the profile phase", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const prof = finalizeEvent({ kind: 0, created_at: 100, tags: [], content: "{}" }, sk);
    const wrongKind = finalizeEvent({ kind: 1, created_at: 200, tags: [], content: "hi" }, sk);
    const wrongAuthor = finalizeEvent(
      { kind: 0, created_at: 300, tags: [], content: "{}" },
      generateSecretKey(),
    );
    const seen: string[] = [];
    const cache = cacheOf([[pk, ["wss://a.example.com"]]]);
    const promise = fetchProfilesViaOutbox([], [pk], (ev) => seen.push(ev.id), cache);
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", wrongKind]);
    ws.push(["EVENT", "tentacle-oneshot", wrongAuthor]);
    ws.push(["EVENT", "tentacle-oneshot", prof]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    const result = await promise;
    expect(seen).toEqual([prof.id]);
    expect(result).toEqual({ lists: 1, profiles: 1 });
  });

  it("waits for the profile query before returning", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const prof = finalizeEvent({ kind: 0, created_at: 100, tags: [], content: "{}" }, sk);
    const cache = cacheOf([[prof.pubkey, ["wss://a.example.com"]]]);
    const promise = fetchProfilesViaOutbox([], [prof.pubkey], () => {}, cache);
    const state = tracked(promise);
    await flush();
    const ws = FakeWS.instances[0];
    ws.open();
    await flush();
    expect(state.done).toBe(false);
    ws.push(["EVENT", "tentacle-oneshot", prof]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    const result = await promise;
    expect(result.profiles).toBe(1);
  });

  it("waits for later chunks of a relay before returning", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const prof = finalizeEvent({ kind: 0, created_at: 100, tags: [], content: "{}" }, sk);
    const pks = [...Array.from({ length: 250 }, (_, i) => `pk-${i}`), prof.pubkey];
    const cache = cacheOf(pks.map((pk) => [pk, ["wss://a.example.com"]]));
    const promise = fetchProfilesViaOutbox([], pks, () => {}, cache);
    const state = tracked(promise);
    await flush();
    const ws1 = FakeWS.instances[0];
    ws1.open();
    ws1.push(["EOSE", "tentacle-oneshot"]);
    await flush();
    expect(FakeWS.instances).toHaveLength(2);
    expect(state.done).toBe(false);
    const ws2 = FakeWS.instances[1];
    ws2.open();
    ws2.push(["EVENT", "tentacle-oneshot", prof]);
    ws2.push(["EOSE", "tentacle-oneshot"]);
    const result = await promise;
    expect(result.profiles).toBe(1);
  });
});

describe("oneShotQuery maxEvents", () => {
  const notes = (count: number) => {
    const sk = generateSecretKey();
    return Array.from({ length: count }, (_, i) =>
      finalizeEvent({ kind: 1, created_at: 1000 + i, tags: [], content: `n${i}` }, sk),
    );
  };

  it("finishes at the cap and closes the socket without waiting for EOSE", async () => {
    FakeWS.instances = [];
    const [a, b, c] = notes(3);
    const promise = oneShotQuery("wss://r.example.com", { kinds: [1] }, 60000, 2);
    const state = tracked(promise);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", a]);
    await flush();
    expect(state.done).toBe(false);
    expect(ws.closes).toBe(0);
    ws.push(["EVENT", "tentacle-oneshot", b]);
    await flush();
    expect(state.done).toBe(true);
    expect(ws.closes).toBe(1);
    ws.push(["EVENT", "tentacle-oneshot", c]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toEqual([a, b]);
    expect(ws.closes).toBe(1);
  });

  it("does not count events whose signature does not verify toward the cap", async () => {
    FakeWS.instances = [];
    const [a, b] = notes(2);
    const promise = oneShotQuery("wss://r.example.com", { kinds: [1] }, 60000, 2);
    const state = tracked(promise);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push([
      "EVENT",
      "tentacle-oneshot",
      {
        id: hex64("0"),
        pubkey: hex64("c"),
        kind: 1,
        created_at: 100,
        tags: [],
        content: "",
        sig: "0".repeat(128),
      },
    ]);
    ws.push(["EVENT", "tentacle-oneshot", a]);
    await flush();
    expect(state.done).toBe(false);
    ws.push(["EVENT", "tentacle-oneshot", b]);
    await expect(promise).resolves.toEqual([a, b]);
    expect(ws.closes).toBe(1);
  });

  it("drops events already expired on arrival without counting them toward the cap", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const now = Math.floor(Date.now() / 1000);
    const expired = finalizeEvent(
      {
        kind: 1,
        created_at: 1000,
        tags: [["expiration", String(now - 60)]],
        content: "expired",
      },
      sk,
    );
    const live = finalizeEvent(
      {
        kind: 1,
        created_at: 1001,
        tags: [["expiration", String(now + 3600)]],
        content: "live",
      },
      sk,
    );
    const promise = oneShotQuery("wss://r.example.com", { kinds: [1] }, 60000, 1);
    const state = tracked(promise);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", expired]);
    await flush();
    expect(state.done).toBe(false);
    expect(ws.closes).toBe(0);
    ws.push(["EVENT", "tentacle-oneshot", live]);
    await expect(promise).resolves.toEqual([live]);
    expect(ws.closes).toBe(1);
  });

  it("resolves empty without opening a socket when the cap is zero", async () => {
    FakeWS.instances = [];
    await expect(oneShotQuery("wss://r.example.com", { kinds: [1] }, 60000, 0)).resolves.toEqual(
      [],
    );
    expect(FakeWS.instances).toHaveLength(0);
  });

  it("collects past any small count when no cap is given", async () => {
    FakeWS.instances = [];
    const evs = notes(3);
    const promise = oneShotQuery("wss://r.example.com", { kinds: [1] }, 60000);
    const state = tracked(promise);
    const ws = FakeWS.instances[0];
    ws.open();
    evs.forEach((ev) => ws.push(["EVENT", "tentacle-oneshot", ev]));
    await flush();
    expect(state.done).toBe(false);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toEqual(evs);
  });

  it("still finishes on EOSE when fewer events than the cap arrive", async () => {
    FakeWS.instances = [];
    const [a] = notes(1);
    const promise = oneShotQuery("wss://r.example.com", { kinds: [1] }, 60000, 5);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", a]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toEqual([a]);
    expect(ws.closes).toBe(1);
  });
});

describe("oneShotQueryResult", () => {
  it("reports an EOSE with no events as a successful empty result", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: true });
  });

  it("reports an auth-required CLOSED as an auth failure, not empty", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["AUTH", "challenge"]);
    ws.push(["CLOSED", "tentacle-oneshot", "auth-required: sign in"]);
    await expect(promise).resolves.toEqual({ events: [], ok: false, failure: "auth" });
    expect(ws.sent.some((m) => m[0] === "AUTH")).toBe(false);
  });

  it("answers AUTH and resends the request when auth is enabled", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const ev = finalizeEvent({ kind: 10002, created_at: 1000, tags: [], content: "" }, sk);
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [10002] },
      60000,
      1,
      undefined,
      { auth: true },
    );
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["CLOSED", "tentacle-oneshot", "auth-required: sign in"]);
    ws.push(["AUTH", "challenge"]);
    const auth = ws.sent.find((m) => m[0] === "AUTH");
    expect(auth).toBeDefined();
    const authEvent = (auth as unknown[])[1] as {
      id: string;
      kind: number;
      created_at: number;
      tags: string[][];
    };
    expect(authEvent.kind).toBe(22242);
    expect((authEvent as { content?: string }).content).toBe("");
    expect(Math.abs(authEvent.created_at - Date.now() / 1000)).toBeLessThan(60);
    expect(authEvent.tags).toEqual([
      ["relay", "wss://r.example.com"],
      ["challenge", "challenge"],
    ]);
    ws.push(["OK", authEvent.id, true, ""]);
    expect(ws.sent.filter((m) => m[0] === "REQ")).toHaveLength(2);
    ws.push(["EVENT", "tentacle-oneshot", ev]);
    await expect(promise).resolves.toStrictEqual({ events: [ev], ok: true });
  });

  it("ignores OK frames that are not for the pending AUTH event", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [10002] },
      60000,
      1,
      undefined,
      { auth: true },
    );
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["OK", "someone-else", false, "no"]);
    ws.push(["NOTICE", "hello", false]);
    ws.push(["AUTH", "challenge"]);
    const auth = ws.sent.find((m) => m[0] === "AUTH") as unknown[];
    const authEvent = auth[1] as { id: string };
    ws.push(["OK", "someone-else", true, ""]);
    ws.push(["NOTICE", authEvent.id, true]);
    expect(ws.sent.filter((m) => m[0] === "REQ")).toHaveLength(1);
    ws.push(["OK", authEvent.id, true, ""]);
    expect(ws.sent.filter((m) => m[0] === "REQ")).toHaveLength(2);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: true });
  });

  it("reports an auth failure when the relay rejects the AUTH event", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [10002] },
      60000,
      1,
      undefined,
      { auth: true },
    );
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["AUTH", "challenge"]);
    const auth = ws.sent.find((m) => m[0] === "AUTH") as unknown[];
    ws.push(["OK", (auth[1] as { id: string }).id, false, "bad auth"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: false, failure: "auth" });
    expect(ws.sent.filter((m) => m[0] === "REQ")).toHaveLength(1);
  });

  it("reports an auth failure when sending the AUTH event throws", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [10002] },
      60000,
      1,
      undefined,
      { auth: true },
    );
    const ws = FakeWS.instances[0];
    ws.open();
    const send = ws.send.bind(ws);
    ws.send = (data: string) => {
      if (data.includes('"AUTH"')) throw new Error("cannot send");
      send(data);
    };
    ws.push(["AUTH", "challenge"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: false, failure: "auth" });
  });

  it("answers a second AUTH challenge and ignores a repeated one", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [10002] },
      60000,
      1,
      undefined,
      { auth: true },
    );
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["AUTH", "Stryker was here!"]);
    ws.push(["AUTH", "Stryker was here!"]);
    expect(ws.sent.filter((m) => m[0] === "AUTH")).toHaveLength(1);
    const first = (ws.sent.find((m) => m[0] === "AUTH") as unknown[])[1] as { id: string };
    ws.push(["OK", first.id, true, ""]);
    expect(ws.sent.filter((m) => m[0] === "REQ")).toHaveLength(2);
    ws.push(["AUTH", "second"]);
    const auths = ws.sent.filter((m) => m[0] === "AUTH");
    expect(auths).toHaveLength(2);
    const second = auths[1][1] as { id: string; tags: string[][]; content: string };
    expect(second.tags).toContainEqual(["challenge", "second"]);
    expect(second.content).toBe("");
    ws.push(["CLOSED", "tentacle-oneshot", "auth-required: sign in"]);
    ws.push(["OK", second.id, true, ""]);
    expect(ws.sent.filter((m) => m[0] === "REQ")).toHaveLength(3);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: true });
  });

  it("answers an empty-string AUTH challenge as the first challenge", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [10002] },
      60000,
      1,
      undefined,
      { auth: true },
    );
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["AUTH", ""]);
    const auths = ws.sent.filter((m) => m[0] === "AUTH");
    expect(auths).toHaveLength(1);
    const authEvent = (auths[0] as unknown[])[1] as { id: string; tags: string[][] };
    expect(authEvent.tags).toContainEqual(["challenge", ""]);
    ws.push(["AUTH", ""]);
    expect(ws.sent.filter((m) => m[0] === "AUTH")).toHaveLength(1);
    ws.push(["OK", authEvent.id, true, ""]);
    expect(ws.sent.filter((m) => m[0] === "REQ")).toHaveLength(2);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: true });
  });

  it("finishes as auth on an auth-required CLOSED after a successful AUTH", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [10002] },
      60000,
      1,
      undefined,
      { auth: true },
    );
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["AUTH", "challenge"]);
    const auth = ws.sent.find((m) => m[0] === "AUTH") as unknown[];
    ws.push(["OK", (auth[1] as { id: string }).id, true, ""]);
    ws.push(["CLOSED", "tentacle-oneshot", "auth-required: sign in"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: false, failure: "auth" });
  });

  it("classifies a timeout after an auth-required CLOSED as auth while AUTH is pending", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [10002] },
      20,
      1,
      undefined,
      { auth: true },
    );
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["CLOSED", "tentacle-oneshot", "auth-required: sign in"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: false, failure: "auth" });
  });

  it("ignores a non-string AUTH challenge", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [10002] },
      60000,
      1,
      undefined,
      { auth: true },
    );
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["AUTH", 42]);
    expect(ws.sent.some((m) => m[0] === "AUTH")).toBe(false);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: true });
  });

  it("reports other CLOSED reasons and socket errors as failures", async () => {
    FakeWS.instances = [];
    const closed = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000);
    FakeWS.instances[0].open();
    FakeWS.instances[0].push(["CLOSED", "tentacle-oneshot", "rate-limited: slow down"]);
    await expect(closed).resolves.toEqual({ events: [], ok: false, failure: "closed" });
    const errored = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000);
    FakeWS.instances[1].onerror?.();
    await expect(errored).resolves.toEqual({ events: [], ok: false, failure: "error" });
  });

  it("reports a timeout after an AUTH challenge as an auth failure", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 20);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["AUTH", "challenge"]);
    await expect(promise).resolves.toEqual({ events: [], ok: false, failure: "auth" });
  });

  it("closes the socket and reports aborted when the signal fires", async () => {
    FakeWS.instances = [];
    const controller = new AbortController();
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [7] },
      60000,
      undefined,
      controller.signal,
    );
    const ws = FakeWS.instances[0];
    ws.open();
    controller.abort();
    await expect(promise).resolves.toEqual({ events: [], ok: false, failure: "aborted" });
    expect(ws.closes).toBe(1);
  });

  it("reports a zero or negative cap as success without opening a socket", async () => {
    FakeWS.instances = [];
    await expect(
      oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000, 0),
    ).resolves.toStrictEqual({ events: [], ok: true });
    await expect(
      oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000, -1),
    ).resolves.toStrictEqual({ events: [], ok: true });
    expect(FakeWS.instances).toHaveLength(0);
  });

  it("reports a socket that cannot be opened as an invalid failure", async () => {
    class ThrowingWS {
      constructor() {
        throw new Error("bad url");
      }
    }
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = ThrowingWS;
    try {
      await expect(
        oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000),
      ).resolves.toStrictEqual({ events: [], ok: false, failure: "invalid" });
    } finally {
      (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
    }
  });

  it("reports reaching the cap as success with no failure", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const ev = finalizeEvent({ kind: 7, created_at: 1000, tags: [], content: "+" }, sk);
    const promise = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000, 1);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", ev]);
    await expect(promise).resolves.toStrictEqual({ events: [ev], ok: true });
  });

  it("reports a plain timeout as a timeout failure", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 20);
    FakeWS.instances[0].open();
    await expect(promise).resolves.toStrictEqual({ events: [], ok: false, failure: "timeout" });
  });

  it("reports a send failure on open as an error failure", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000);
    const ws = FakeWS.instances[0];
    ws.send = () => {
      throw new Error("cannot send");
    };
    ws.open();
    await expect(promise).resolves.toStrictEqual({ events: [], ok: false, failure: "error" });
    expect(ws.closes).toBe(1);
  });

  it("reports socket error and close after an AUTH challenge as auth failures", async () => {
    FakeWS.instances = [];
    const errored = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000);
    FakeWS.instances[0].open();
    FakeWS.instances[0].push(["AUTH", "challenge"]);
    FakeWS.instances[0].onerror?.();
    await expect(errored).resolves.toStrictEqual({ events: [], ok: false, failure: "auth" });
    const closed = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000);
    FakeWS.instances[1].open();
    FakeWS.instances[1].push(["AUTH", "challenge"]);
    FakeWS.instances[1].onclose?.();
    await expect(closed).resolves.toStrictEqual({ events: [], ok: false, failure: "auth" });
  });

  it("reports a plain socket close as an error failure", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000);
    FakeWS.instances[0].open();
    FakeWS.instances[0].onclose?.();
    await expect(promise).resolves.toStrictEqual({ events: [], ok: false, failure: "error" });
  });

  it("reports a CLOSED frame without a reason as a closed failure", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["CLOSED", "tentacle-oneshot"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: false, failure: "closed" });
  });

  it("ignores EVENT frames whose payload is not an event object", async () => {
    FakeWS.instances = [];
    const promise = oneShotQueryResult("wss://r.example.com", { kinds: [7] }, 60000);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", "not-an-event"]);
    ws.push(["EVENT", "tentacle-oneshot", 42]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: true });
  });

  it("removes its abort listener when the query finishes", async () => {
    FakeWS.instances = [];
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    const promise = oneShotQueryResult(
      "wss://r.example.com",
      { kinds: [7] },
      60000,
      undefined,
      controller.signal,
    );
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EOSE", "tentacle-oneshot"]);
    await expect(promise).resolves.toStrictEqual({ events: [], ok: true });
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("does not open a socket when already aborted", async () => {
    FakeWS.instances = [];
    const controller = new AbortController();
    controller.abort();
    await expect(
      oneShotQueryResult(
        "wss://r.example.com",
        { kinds: [7] },
        60000,
        undefined,
        controller.signal,
      ),
    ).resolves.toEqual({ events: [], ok: false, failure: "aborted" });
    expect(FakeWS.instances).toHaveLength(0);
  });
});

describe("runLimited", () => {
  it("runs every item with at most the given number in flight", async () => {
    const gates: (() => void)[] = [];
    const started: number[] = [];
    const state = { active: 0, maxActive: 0 };
    const promise = runLimited([1, 2, 3, 4, 5], 2, async (item) => {
      started.push(item);
      state.active++;
      state.maxActive = Math.max(state.maxActive, state.active);
      await new Promise<void>((resolve) => gates.push(resolve));
      state.active--;
    });
    await flush();
    expect(started).toEqual([1, 2]);
    gates[0]();
    await flush();
    expect(started).toEqual([1, 2, 3]);
    gates[1]();
    gates[2]();
    await flush();
    expect(started).toEqual([1, 2, 3, 4, 5]);
    gates[3]();
    gates[4]();
    await promise;
    expect(state.maxActive).toBe(2);
    expect(state.active).toBe(0);
  });

  it("resolves without calling fn for no items", async () => {
    const seen: number[] = [];
    await runLimited([] as number[], 3, async (item) => {
      seen.push(item);
    });
    expect(seen).toEqual([]);
  });

  it("stops picking up new items after abort", async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    await runLimited(
      [1, 2, 3],
      1,
      async (item) => {
        seen.push(item);
        controller.abort();
      },
      controller.signal,
    );
    expect(seen).toEqual([1]);
  });
});
