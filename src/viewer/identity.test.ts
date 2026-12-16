import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolLike } from "../core/pool";
import type { RelayListStore } from "../core/stores";
import type { NostrEvent } from "../types";
import { CONTACTS_FALLBACK_MS, RELAY_LIST_TIMEOUT_MS } from "../constants";
import { IdentityControl } from "./identity";
import type { ViewerState } from "./state";
import { flush } from "../test-helpers";

const lookups = vi.hoisted(() => ({
  relayList: 0,
  contacts: 0,
  contactsEv: null as unknown,
  relayListEv: null as unknown,
  relayListGate: null as Promise<unknown> | null,
  contactsGate: null as Promise<unknown> | null,
}));

vi.mock("../core/query", () => ({
  fetchRelayListViaLookup: async () => {
    lookups.relayList += 1;
    return lookups.relayListGate ?? lookups.relayListEv;
  },
  fetchContactsViaLookup: async () => {
    lookups.contacts += 1;
    return lookups.contactsGate ?? lookups.contactsEv;
  },
}));

const PK = "a".repeat(64);

function listEv(id: string, createdAt: number, urls: string[]): NostrEvent {
  return {
    id,
    pubkey: PK,
    created_at: createdAt,
    kind: 10002,
    tags: urls.map((u) => ["r", u]),
    content: "",
    sig: "s",
  };
}

function harness(relays: string[], withBusy = true, hosted?: boolean | (() => boolean)) {
  const settings = {
    relays: relays.map((url) => ({ url, on: true })),
    positions: {},
  } as unknown as ViewerState;
  const wants: string[] = [];
  const relayListWants: string[] = [];
  const retains: string[][] = [];
  const puts: string[] = [];
  const drops: number[] = [];
  const busy: boolean[] = [];
  const listUpdates: string[] = [];
  const feedAuthors: (string[] | null)[] = [];
  const identity = new IdentityControl({
    settings,
    pool: {
      wantRelayList: (pk: string) => relayListWants.push(pk),
      wantContacts: (pk: string) => wants.push(pk),
      setFeedAuthors: (authors: string[] | null) => feedAuthors.push(authors),
    } as unknown as PoolLike,
    relayLists: { put: (ev: { id: string }) => puts.push(ev.id) } as unknown as RelayListStore,
    retainAuthors: (authors: Set<string>) => retains.push([...authors].sort()),
    dropBacklog: () => drops.push(1),
    onRelayList: (pubkey: string) => listUpdates.push(pubkey),
    ...(hosted === undefined
      ? {}
      : { lookupEnabled: () => !(typeof hosted === "function" ? hosted() : hosted) }),
    ...(withBusy ? { onImportBusy: (b: boolean) => busy.push(b) } : {}),
  });
  return {
    identity,
    settings,
    wants,
    relayListWants,
    retains,
    feedAuthors,
    puts,
    drops,
    busy,
    listUpdates,
  };
}

describe("IdentityControl fetchReadRelays", () => {
  it("does nothing without a pubkey", async () => {
    const { identity, relayListWants, busy } = harness([]);
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(relayListWants).toEqual([]);
    expect(busy).toEqual([]);
  });

  it("returns read relays found by the bootstrap lookup and reports busy", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = listEv("ev1", 100, ["wss://listed.example.com"]);
    const { identity, settings, relayListWants, busy, listUpdates } = harness([]);
    settings.pubkey = PK;
    const fetched = identity.fetchReadRelays();
    expect(relayListWants).toEqual([PK]);
    expect(busy).toEqual([true, true]);
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
    expect(lookups.relayList).toBe(1);
    expect(settings.relays).toEqual([]);
    expect(listUpdates).toEqual([PK]);
    expect(busy.at(-1)).toBe(false);
    lookups.relayListEv = null;
  });

  it("returns read, unmarked and local relays, excluding write-only and non-websocket ones", async () => {
    const { identity, settings } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList({
      ...listEv("ev1", 100, []),
      tags: [
        ["r", "wss://read.example.com", "read"],
        ["r", "wss://write.example.com", "write"],
        ["r", "wss://both.example.com"],
        ["r", "ws://127.0.0.1:7777"],
        ["r", "wss://read.example.com", "read"],
        ["r", "https://web.example.com"],
      ],
    });
    await expect(fetched).resolves.toEqual([
      "wss://read.example.com",
      "wss://both.example.com",
      "ws://127.0.0.1:7777",
    ]);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);
  });

  it("joins concurrent fetches into one request", async () => {
    const { identity, relayListWants, busy } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const first = identity.fetchReadRelays();
    const second = identity.fetchReadRelays();
    expect(relayListWants).toEqual([PK]);
    expect(busy).toEqual([false, true]);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(first).resolves.toEqual(["wss://listed.example.com"]);
    await expect(second).resolves.toEqual(["wss://listed.example.com"]);
    expect(busy).toEqual([false, true, false]);
  });
});

describe("IdentityControl relay list notification", () => {
  it("notifies for a list that is not the user's own, without adding relays", () => {
    const { identity, settings, listUpdates } = harness(["wss://own.example.com"]);
    identity.applyRelayList({
      ...listEv("ev-other", 100, []),
      pubkey: "b".repeat(64),
    });
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);
    expect(listUpdates).toEqual(["b".repeat(64)]);
  });
});

describe("IdentityControl relay list fetch", () => {
  beforeEach(() => vi.stubGlobal("window", globalThis));
  afterEach(() => vi.unstubAllGlobals());

  it("holds whenImportSettled until the relay list lands", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    await identity.whenImportSettled();
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
    await waiting;
    expect(settled).toBe(true);
  });

  it("returns the same list again on a repeated fetch, and never adds relays itself", async () => {
    const { identity, settings } = harness(["wss://own.example.com"]);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.setPubkey(PK);

    const first = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(first).resolves.toEqual(["wss://listed.example.com"]);

    const second = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(second).resolves.toEqual(["wss://listed.example.com"]);

    const newer = listEv("ev2", 200, ["wss://other.example.com"]);
    identity.applyRelayList(newer);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);

    const third = identity.fetchReadRelays();
    identity.applyRelayList(newer);
    await expect(third).resolves.toEqual(["wss://other.example.com"]);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);
  });

  it("searches lookup again on a repeated fetch with no relays", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity } = harness([]);
    identity.setPubkey(PK);
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(1);

    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(2);

    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
    expect(lookups.relayList).toBe(3);
  });

  it("includes local relays in the returned list for the host to merge", async () => {
    const { identity, settings } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(
      listEv("ev1", 100, ["ws://127.0.0.1:7777", "wss://listed.example.com"]),
    );
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);

    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(
      listEv("ev2", 200, ["ws://127.0.0.1:7777", "wss://listed.example.com"]),
    );
    await expect(fetched).resolves.toEqual(["ws://127.0.0.1:7777", "wss://listed.example.com"]);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);
  });

  it("resolves empty on timeout, then returns local relays when the list is fetched again", async () => {
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      const { identity, settings } = harness(["wss://own.example.com"]);
      identity.setPubkey(PK);
      const fetched = identity.fetchReadRelays();
      await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
      await expect(fetched).resolves.toEqual([]);

      const ev = listEv("ev1", 100, ["ws://127.0.0.1:7777", "wss://listed.example.com"]);
      identity.applyRelayList(ev);
      expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);

      const again = identity.fetchReadRelays();
      identity.applyRelayList(ev);
      await expect(again).resolves.toEqual(["ws://127.0.0.1:7777", "wss://listed.example.com"]);

      const newer = identity.fetchReadRelays();
      identity.applyRelayList(listEv("ev2", 200, ["ws://192.168.1.1:7777"]));
      await expect(newer).resolves.toEqual(["ws://192.168.1.1:7777"]);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("resolves empty on cancel, and a later fetch still returns local relays", async () => {
    const { identity, busy } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.cancelImport();
    await expect(fetched).resolves.toEqual([]);
    expect(busy.at(-1)).toBe(false);

    const again = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev1", 100, ["ws://127.0.0.1:7777"]));
    await expect(again).resolves.toEqual(["ws://127.0.0.1:7777"]);
  });

  it("resolves empty on a pubkey change but keeps a fetch for the same pubkey", async () => {
    const changed = harness(["wss://own.example.com"]);
    changed.identity.setPubkey(PK);
    const pending = changed.identity.fetchReadRelays();
    const other = "b".repeat(64);
    changed.identity.setPubkey(other);
    await expect(pending).resolves.toEqual([]);
    const fetchedOther = changed.identity.fetchReadRelays();
    changed.identity.applyRelayList({
      ...listEv("ev1", 100, ["ws://127.0.0.1:7777", "wss://listed.example.com"]),
      pubkey: other,
    });
    await expect(fetchedOther).resolves.toEqual([
      "ws://127.0.0.1:7777",
      "wss://listed.example.com",
    ]);

    const same = harness(["wss://own.example.com"]);
    same.identity.setPubkey(PK);
    const fetchedSame = same.identity.fetchReadRelays();
    same.identity.setPubkey(PK);
    same.identity.applyRelayList(listEv("ev1", 100, ["ws://127.0.0.1:7777"]));
    await expect(fetchedSame).resolves.toEqual(["ws://127.0.0.1:7777"]);
  });

  it("resolves empty on reset, and the same list returns on the next fetch", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const pending = identity.fetchReadRelays();
    identity.reset();
    await expect(pending).resolves.toEqual([]);

    const ev = listEv("ev1", 100, ["ws://127.0.0.1:7777"]);
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(fetched).resolves.toEqual(["ws://127.0.0.1:7777"]);
  });

  it("leaves an off relay off when it appears in the fetched list", async () => {
    const { identity, settings } = harness(["wss://listed.example.com"]);
    settings.relays[0].on = false;
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
    expect(settings.relays).toEqual([{ url: "wss://listed.example.com", on: false }]);
  });
});

describe("IdentityControl pubkey change and reset", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("accepts the new pubkey's older relay list after a pubkey change", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const first = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev2", 200, ["wss://listed.example.com"]));
    await expect(first).resolves.toEqual(["wss://listed.example.com"]);
    const other = "b".repeat(64);
    identity.setPubkey(other);
    const second = identity.fetchReadRelays();
    identity.applyRelayList({
      id: "ev1",
      pubkey: other,
      created_at: 100,
      kind: 10002,
      tags: [["r", "wss://other.example.com"]],
      content: "",
      sig: "s",
    });
    await expect(second).resolves.toEqual(["wss://other.example.com"]);
  });

  it("releases import waiters on reset", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    identity.reset();
    await expect(fetched).resolves.toEqual([]);
    await waiting;
    expect(settled).toBe(true);
  });
});

describe("IdentityControl pubkey bootstrap", () => {
  it("searches lookup relays when no relay is on, fetches via relays otherwise", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const none = harness([]);
    none.identity.setPubkey(PK);
    await expect(none.identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(1);
    expect(none.relayListWants).toEqual([PK]);

    const off = harness(["wss://own.example.com"]);
    off.settings.relays[0].on = false;
    off.identity.setPubkey(PK);
    await expect(off.identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(2);

    const some = harness(["wss://own.example.com"]);
    some.identity.setPubkey(PK);
    const fetched = some.identity.fetchReadRelays();
    expect(some.relayListWants).toEqual([PK]);
    expect(lookups.relayList).toBe(2);
    some.identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("does not want a relay list or search lookup just because a pubkey was set", async () => {
    lookups.relayList = 0;
    const { identity, relayListWants } = harness([]);
    identity.setPubkey(PK);
    await flush();
    expect(relayListWants).toEqual([]);
    expect(lookups.relayList).toBe(0);
  });
});
describe("IdentityControl contacts fallback", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("looks contacts up at once when no relay is on, and only once per pubkey", async () => {
    lookups.contacts = 0;
    const { identity, settings, wants } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    expect(lookups.contacts).toBe(1);
    expect(wants).toEqual([PK]);

    identity.applyFeed();
    await flush();
    expect(lookups.contacts).toBe(1);
    expect(wants).toEqual([PK, PK]);
  });

  it("retries contacts lookup after an empty result outside follow feed", async () => {
    lookups.contacts = 0;
    lookups.contactsEv = null;
    const { identity, settings } = harness([]);
    identity.setPubkey(PK);
    settings.followees = ["b".repeat(64)];
    settings.feed = "follow";
    identity.applyFeed();
    await flush();
    expect(lookups.contacts).toBe(1);
    settings.followees = undefined;
    identity.applyFeed();
    await flush();
    expect(lookups.contacts).toBe(2);
  });

  it("does not retry contacts lookup after an empty result while the sweep is pending", async () => {
    lookups.contacts = 0;
    lookups.contactsEv = null;
    const { identity, settings } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    expect(lookups.contacts).toBe(1);
    expect(settings.followees).toEqual([]);
    settings.followees = undefined;
    identity.applyFeed();
    await flush();
    expect(lookups.contacts).toBe(1);
  });

  it("keeps the contacts tried marker when the pubkey changed during the lookup", async () => {
    lookups.contacts = 0;
    lookups.contactsEv = null;
    const { identity, settings } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    expect(lookups.contacts).toBe(1);
    settings.pubkey = "b".repeat(64);
    settings.followees = ["c".repeat(64)];
    await flush();
    settings.pubkey = PK;
    settings.followees = undefined;
    identity.applyFeed();
    await flush();
    expect(lookups.contacts).toBe(1);
  });

  it("feeds no authors while followees are not loaded yet", () => {
    const { identity, settings, feedAuthors } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    settings.pubkey = PK;
    settings.followees = undefined;
    identity.applyFeed();
    expect(feedAuthors.at(-1)).toEqual([]);
    identity.stop();
  });

  it("falls back to lookup when contacts do not arrive in time", async () => {
    lookups.contacts = 0;
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      const { identity, settings } = harness(["wss://own.example.com"]);
      settings.feed = "follow";
      identity.setPubkey(PK);
      await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS - 1);
      expect(lookups.contacts).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(lookups.contacts).toBe(1);
      identity.stop();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("does not fall back when contacts arrive via the pool first", async () => {
    lookups.contacts = 0;
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      const { identity, settings } = harness(["wss://own.example.com"]);
      settings.feed = "follow";
      identity.setPubkey(PK);
      identity.applyContacts({
        id: "c1",
        pubkey: PK,
        created_at: 100,
        kind: 3,
        tags: [["p", "b".repeat(64)]],
        content: "",
        sig: "s",
      });
      await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS);
      expect(lookups.contacts).toBe(0);
      identity.stop();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("waits for the pool when a relay is on", async () => {
    lookups.contacts = 0;
    const { identity, settings, wants } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    expect(lookups.contacts).toBe(0);
    expect(wants).toEqual([PK]);
    identity.stop();
  });
});

describe("IdentityControl feed sweep", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const contactsEv = (id: string, createdAt: number, followees: string[]): NostrEvent => ({
    id,
    pubkey: PK,
    created_at: createdAt,
    kind: 3,
    tags: followees.map((f) => ["p", f]),
    content: "",
    sig: "s",
  });

  it("sweeps to the first contacts only", () => {
    const { identity, settings, retains, feedAuthors } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    const f1 = "b".repeat(64);
    const f2 = "c".repeat(64);
    identity.applyContacts(contactsEv("c1", 100, [f1]));
    expect(retains).toEqual([[PK, f1].sort()]);
    expect(feedAuthors.at(-1)).toEqual([f1, PK]);

    identity.applyContacts(contactsEv("c2", 200, [f1, f2]));
    expect(retains).toHaveLength(1);
    expect(feedAuthors.at(-1)).toEqual([f1, f2, PK]);
    identity.stop();
  });

  it("retains the cached followees on applyFeed and does not sweep again", () => {
    const { identity, settings, retains } = harness(["wss://own.example.com"]);
    const f1 = "b".repeat(64);
    settings.feed = "follow";
    settings.pubkey = PK;
    settings.followees = [f1];
    identity.applyFeed();
    expect(retains).toEqual([[PK, f1].sort()]);

    identity.applyContacts(contactsEv("c1", 100, [f1, "c".repeat(64)]));
    expect(retains).toHaveLength(1);
    identity.stop();
  });

  it("sweeps to just the pubkey when the contacts lookup finds nothing", async () => {
    const { identity, settings, retains, feedAuthors } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    expect(settings.followees).toEqual([]);
    expect(retains).toEqual([[PK]]);
    expect(feedAuthors.at(-1)).toEqual([PK]);
  });
});
describe("IdentityControl relay list watermark", () => {
  it("does not apply an older list even when its id sorts first", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const ev = listEv("ev2", 200, ["wss://other.example.com"]);
    identity.applyRelayList(ev);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(fetched).resolves.toEqual(["wss://other.example.com"]);
  });

  it("applies a same-timestamp list whose id sorts first", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev2", 200, ["wss://other.example.com"]));
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev1", 200, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("does not resolve a fetch with a same-timestamp list with a different id", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const ev = listEv("ev2", 200, ["wss://other.example.com"]);
    identity.applyRelayList(ev);
    const fetched = identity.fetchReadRelays();
    let settled = false;
    void fetched.then(() => {
      settled = true;
    });
    identity.applyRelayList(listEv("ev9", 200, ["wss://listed.example.com"]));
    await flush();
    expect(settled).toBe(false);
    identity.applyRelayList(ev);
    await expect(fetched).resolves.toEqual(["wss://other.example.com"]);
  });

  it("does not resolve a fetch with an older list with the same id", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const ev = listEv("ev2", 200, ["wss://other.example.com"]);
    identity.applyRelayList(ev);
    const fetched = identity.fetchReadRelays();
    let settled = false;
    void fetched.then(() => {
      settled = true;
    });
    identity.applyRelayList(listEv("ev2", 100, ["wss://listed.example.com"]));
    await flush();
    expect(settled).toBe(false);
    identity.applyRelayList(ev);
    await expect(fetched).resolves.toEqual(["wss://other.example.com"]);
  });
});

describe("IdentityControl fetch settling and clearing", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not settle a fetch on a stale list", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const ev = listEv("ev2", 200, ["wss://listed.example.com"]);
    identity.applyRelayList(ev);

    const fetched = identity.fetchReadRelays();
    let settled = false;
    void fetched.then(() => {
      settled = true;
    });
    identity.applyRelayList(listEv("ev1", 100, ["wss://other.example.com"]));
    await flush();
    expect(settled).toBe(false);
    identity.applyRelayList(ev);
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("a fetch during an awaiting fetch joins it instead of starting another", async () => {
    const { identity, relayListWants } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const first = identity.fetchReadRelays();
    const second = identity.fetchReadRelays();
    expect(relayListWants).toEqual([PK]);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(first).resolves.toEqual(["wss://listed.example.com"]);
    await expect(second).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("clearPubkey drops the pubkey and followees and falls back to public authors", () => {
    const { identity, settings, retains, feedAuthors } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    identity.applyContacts({
      id: "c1",
      pubkey: PK,
      created_at: 100,
      kind: 3,
      tags: [["p", "b".repeat(64)]],
      content: "",
      sig: "s",
    });
    const retainCount = retains.length;
    identity.clearPubkey();
    expect(settings.pubkey).toBeUndefined();
    expect(settings.followees).toBeUndefined();
    expect(feedAuthors.at(-1)).toBeNull();
    expect(retains).toHaveLength(retainCount);
    identity.stop();
  });

  it("falls back to public authors in the follow feed without a pubkey", () => {
    const { identity, settings, retains, feedAuthors, wants } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    identity.applyFeed();
    expect(feedAuthors).toEqual([null]);
    expect(retains).toEqual([]);
    expect(wants).toEqual([]);
    identity.stop();
  });

  it("does not sweep from the contacts fallback after leaving the follow feed", async () => {
    lookups.contacts = 0;
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      const { identity, settings, retains, feedAuthors } = harness(["wss://own.example.com"]);
      settings.feed = "follow";
      identity.setPubkey(PK);
      settings.feed = undefined;
      identity.applyFeed();
      expect(feedAuthors.at(-1)).toBeNull();
      await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS);
      expect(lookups.contacts).toBe(1);
      expect(settings.followees).toBeUndefined();
      expect(retains).toEqual([]);
      identity.stop();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe("IdentityControl relay list guard", () => {
  it("ignores relay lists when no pubkey is set or for another pubkey", async () => {
    const { identity, settings } = harness(["wss://own.example.com"]);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.applyRelayList(ev);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);

    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    let settled = false;
    void fetched.then(() => {
      settled = true;
    });
    identity.applyRelayList({
      ...listEv("ev2", 200, ["wss://other.example.com"]),
      pubkey: "d".repeat(64),
    });
    await flush();
    expect(settled).toBe(false);
    identity.applyRelayList(ev);
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("applies a relay list outside a fetch without adding relays", async () => {
    const { identity, settings } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    const newer = listEv("ev2", 200, ["wss://other.example.com"]);
    identity.applyRelayList(newer);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);

    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(newer);
    await expect(fetched).resolves.toEqual(["wss://other.example.com"]);
  });
});
describe("IdentityControl contacts lookup result", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    lookups.contactsEv = null;
  });

  it("applies contacts returned by the lookup", async () => {
    const f1 = "b".repeat(64);
    lookups.contactsEv = {
      id: "c1",
      pubkey: PK,
      created_at: 100,
      kind: 3,
      tags: [["p", f1]],
      content: "",
      sig: "s",
    };
    const { identity, settings, retains } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    expect(settings.followees).toEqual([f1]);
    expect(retains).toEqual([[PK, f1].sort()]);
  });

  it("does not sweep for a pubkey replaced while the lookup is in flight", async () => {
    const pk2 = "e".repeat(64);
    const { identity, settings, retains } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    identity.setPubkey(pk2);
    await flush();
    expect(retains).toEqual([[pk2]]);
  });
});

describe("IdentityControl contacts guard", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ignores contacts when no pubkey is set or for another pubkey", () => {
    const { identity, settings } = harness(["wss://own.example.com"]);
    const ev = {
      id: "c1",
      pubkey: PK,
      created_at: 100,
      kind: 3,
      tags: [["p", "b".repeat(64)]],
      content: "",
      sig: "s",
    };
    identity.applyContacts(ev);
    expect(settings.followees).toBeUndefined();

    identity.setPubkey(PK);
    identity.applyContacts({ ...ev, pubkey: "d".repeat(64) });
    expect(settings.followees).toBeUndefined();
    identity.stop();
  });
});

describe("IdentityControl contacts watermark and pubkey apply", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not apply older contacts over newer ones", () => {
    const f1 = "b".repeat(64);
    const f2 = "c".repeat(64);
    const { identity, settings } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    const ev = (id: string, createdAt: number, followees: string[]): NostrEvent => ({
      id,
      pubkey: PK,
      created_at: createdAt,
      kind: 3,
      tags: followees.map((f) => ["p", f]),
      content: "",
      sig: "s",
    });
    identity.applyContacts(ev("c2", 200, [f2]));
    identity.applyContacts(ev("c1", 100, [f1]));
    expect(settings.followees).toEqual([f2]);
    identity.stop();
  });

  it("does not touch the feed when setting a pubkey outside the follow feed", () => {
    const { identity, feedAuthors, retains } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    expect(feedAuthors).toEqual([]);
    expect(retains).toEqual([]);
  });
});
describe("IdentityControl reset", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("clears watermarks and lookup latches", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, settings } = harness([]);
    identity.setPubkey(PK);
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(1);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.applyRelayList(ev);
    const contacts = {
      id: "c1",
      pubkey: PK,
      created_at: 100,
      kind: 3,
      tags: [["p", "b".repeat(64)]],
      content: "",
      sig: "s",
    };
    identity.applyContacts(contacts);
    expect(settings.followees).toEqual(["b".repeat(64)]);

    identity.reset();
    delete settings.followees;
    const fetched = identity.fetchReadRelays();
    expect(lookups.relayList).toBe(2);
    identity.applyRelayList(ev);
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
    identity.applyContacts(contacts);
    expect(settings.followees).toEqual(["b".repeat(64)]);
    await identity.bootstrapFromLookup(PK);
    expect(lookups.relayList).toBe(2);
  });

  it("resolves a pending fetch empty, whether or not one was awaiting", async () => {
    const awaiting = harness(["wss://own.example.com"]);
    awaiting.identity.setPubkey(PK);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    awaiting.identity.applyRelayList(ev);
    const pending = awaiting.identity.fetchReadRelays();
    awaiting.identity.reset();
    await expect(pending).resolves.toEqual([]);
    const fetched = awaiting.identity.fetchReadRelays();
    awaiting.identity.applyRelayList(ev);
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);

    const idle = harness(["wss://own.example.com"]);
    idle.identity.setPubkey(PK);
    idle.identity.reset();
    const fetchedIdle = idle.identity.fetchReadRelays();
    idle.identity.applyRelayList(listEv("ev2", 200, ["wss://other.example.com"]));
    await expect(fetchedIdle).resolves.toEqual(["wss://other.example.com"]);
  });
});

describe("IdentityControl mutation gaps", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
    lookups.relayListEv = null;
    lookups.contactsEv = null;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("trims the pubkey and rejects malformed values without side effects", () => {
    const { identity, settings, feedAuthors, retains } = harness(["wss://own.example.com"]);
    expect(identity.setPubkey("not-a-key")).toBe(false);
    expect(identity.setPubkey(`x${PK}`)).toBe(false);
    expect(identity.setPubkey(`${PK}x`)).toBe(false);
    expect(settings.pubkey).toBeUndefined();
    expect(feedAuthors).toEqual([]);
    expect(retains).toEqual([]);
    expect(identity.setPubkey(`  ${PK}  `)).toBe(true);
    expect(settings.pubkey).toBe(PK);
  });

  it("stores every relay list it sees, and clearPubkey drops the key", () => {
    const { identity, settings, puts } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList({ ...listEv("other", 100, []), pubkey: "d".repeat(64) });
    expect(puts).toEqual(["other"]);
    identity.clearPubkey();
    expect(settings.pubkey).toBeUndefined();
  });

  it("drops the backlog and falls back to public authors with no pubkey in follow mode", () => {
    const { identity, settings, feedAuthors, retains, drops } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    identity.applyFeed();
    expect(drops).toHaveLength(1);
    expect(feedAuthors).toEqual([null]);
    expect(retains).toEqual([]);
  });

  it("feeds cached followees plus the pubkey itself, deduplicated", () => {
    const { identity, settings, feedAuthors, retains } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    settings.pubkey = PK;
    settings.followees = ["b".repeat(64), PK];
    identity.applyFeed();
    expect(feedAuthors.at(-1)).toEqual(["b".repeat(64), PK]);
    expect(retains.at(-1)).toEqual(["b".repeat(64), PK].sort());
    identity.stop();
  });

  it("applies a relay list found by a direct bootstrap lookup", async () => {
    lookups.relayListEv = listEv("ev1", 100, ["wss://listed.example.com"]);
    const { identity, settings, puts } = harness([]);
    settings.pubkey = PK;
    await identity.bootstrapFromLookup(PK);
    expect(puts).toEqual(["ev1"]);
    expect(settings.relays).toEqual([]);
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
    lookups.relayListEv = null;
  });

  it("settles a fetch when a list at time zero arrives", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev0", 0, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("updates followees when contacts land and when the lookup sweep settles", async () => {
    const { identity, settings } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    identity.applyContacts({
      id: "c1",
      pubkey: PK,
      created_at: 100,
      kind: 3,
      tags: [["p", "b".repeat(64)]],
      content: "",
      sig: "s",
    });
    expect(settings.followees).toEqual(["b".repeat(64)]);
    identity.stop();

    const second = harness([]);
    second.settings.feed = "follow";
    second.identity.setPubkey(PK);
    await flush();
    expect(second.settings.followees).toEqual([]);
  });
  it("cancels the contacts fallback timer on contacts, reset and stop", async () => {
    vi.useFakeTimers();
    const first = harness(["wss://own.example.com"]);
    first.settings.feed = "follow";
    first.identity.setPubkey(PK);
    first.identity.applyContacts({
      id: "c1",
      pubkey: PK,
      created_at: 100,
      kind: 3,
      tags: [],
      content: "",
      sig: "s",
    });
    lookups.contacts = 0;
    await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS);
    expect(lookups.contacts).toBe(0);

    const second = harness(["wss://own.example.com"]);
    second.settings.feed = "follow";
    second.identity.setPubkey(PK);
    second.identity.reset();
    await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS);
    expect(lookups.contacts).toBe(0);

    const third = harness(["wss://own.example.com"]);
    third.settings.feed = "follow";
    third.identity.setPubkey(PK);
    third.identity.stop();
    await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS);
    expect(lookups.contacts).toBe(0);
  });
});
describe("IdentityControl import busy reporting", () => {
  beforeEach(() => vi.stubGlobal("window", globalThis));
  afterEach(() => vi.unstubAllGlobals());
  it("reports busy from fetch until the relay list lands", async () => {
    const { identity, busy } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    expect(busy).toEqual([false, true]);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
    expect(busy).toEqual([false, true, false]);
  });

  it("reports busy during the bootstrap lookup and settles after it", async () => {
    lookups.relayListEv = null;
    const { identity, busy } = harness([]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    expect(busy).toEqual([false, true, true]);
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await expect(fetched).resolves.toEqual([]);
    await waiting;
    expect(settled).toBe(true);
    expect(busy.at(-1)).toBe(false);
  });

  it("stop ends an awaiting fetch, releases waiters and reports idle", async () => {
    const { identity, settings, busy } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    identity.stop();
    await expect(fetched).resolves.toEqual([]);
    await waiting;
    expect(settled).toBe(true);
    expect(busy.at(-1)).toBe(false);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.applyRelayList(ev);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);
    const again = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(again).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("clearPubkey during the bootstrap lookup resolves empty and ignores the result", async () => {
    lookups.relayListEv = listEv("ev1", 100, ["wss://listed.example.com"]);
    const { identity, settings, puts, busy } = harness([]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.clearPubkey();
    await expect(fetched).resolves.toEqual([]);
    await flush();
    expect(puts).toEqual([]);
    expect(settings.relays).toEqual([]);
    expect(busy.at(-1)).toBe(false);
    lookups.relayListEv = null;
  });

  it("stop during the bootstrap lookup resolves empty and reports idle", async () => {
    lookups.relayListEv = null;
    const { identity, busy } = harness([]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.stop();
    await expect(fetched).resolves.toEqual([]);
    expect(busy.at(-1)).toBe(false);
    await flush();
    expect(busy.at(-1)).toBe(false);
  });

  it("a concurrent fetch during the bootstrap lookup joins it and settles with the list", async () => {
    let resolveLookup: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      resolveLookup = resolve;
    });
    const { identity, busy } = harness([]);
    identity.setPubkey(PK);
    const first = identity.fetchReadRelays();
    const second = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(first).resolves.toEqual(["wss://listed.example.com"]);
    await expect(second).resolves.toEqual(["wss://listed.example.com"]);
    expect(busy.at(-1)).toBe(false);
    resolveLookup(null);
    lookups.relayListGate = null;
    await flush();
    expect(busy.at(-1)).toBe(false);
  });

  it("a second fetch looks up again after the first settles", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, settings } = harness([]);
    settings.pubkey = PK;
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(1);
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(2);
  });

  it("a concurrent fetch during the bootstrap lookup does not look up twice", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, settings } = harness([]);
    settings.pubkey = PK;
    const first = identity.fetchReadRelays();
    const second = identity.fetchReadRelays();
    await expect(first).resolves.toEqual([]);
    await expect(second).resolves.toEqual([]);
    expect(lookups.relayList).toBe(1);
  });

  it("clearing the pubkey during the lookup lets a later fetch look up", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, settings } = harness([]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.clearPubkey();
    await expect(fetched).resolves.toEqual([]);
    await flush();
    settings.pubkey = PK;
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(2);
  });

  it("reset during an awaiting fetch drops to idle", async () => {
    const { identity, busy } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.reset();
    await expect(fetched).resolves.toEqual([]);
    expect(busy.at(-1)).toBe(false);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.applyRelayList(ev);
    const again = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(again).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("does not apply a relay list stamped before any real event", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    let settled = false;
    void fetched.then(() => {
      settled = true;
    });
    identity.applyRelayList(listEv("a", -1, ["wss://listed.example.com"]));
    await flush();
    expect(settled).toBe(false);
    identity.cancelImport();
    await expect(fetched).resolves.toEqual([]);
  });
});
describe("IdentityControl contacts fallback guards", () => {
  beforeEach(() => vi.stubGlobal("window", globalThis));
  afterEach(() => vi.unstubAllGlobals());
  it("does not fall back when contacts at time zero already arrived", async () => {
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      lookups.contacts = 0;
      const { identity, settings } = harness(["wss://own.example.com"]);
      settings.feed = "follow";
      identity.setPubkey(PK);
      identity.applyContacts({
        id: "c0",
        pubkey: PK,
        created_at: 0,
        kind: 3,
        tags: [["p", "b".repeat(64)]],
        content: "",
        sig: "s",
      });
      await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS + 100);
      expect(lookups.contacts).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("does not fall back after the pubkey changed", async () => {
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      lookups.contacts = 0;
      const { identity, settings } = harness(["wss://own.example.com"]);
      settings.feed = "follow";
      identity.setPubkey(PK);
      identity.clearPubkey();
      await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS + 100);
      expect(lookups.contacts).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("falls back to lookup when contacts never arrive", async () => {
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      lookups.contacts = 0;
      lookups.contactsEv = null;
      const { identity, settings } = harness(["wss://own.example.com"]);
      settings.feed = "follow";
      identity.setPubkey(PK);
      await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS + 100);
      expect(lookups.contacts).toBe(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("looks up contacts again after reset", async () => {
    lookups.contacts = 0;
    lookups.contactsEv = null;
    const { identity, settings } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    expect(lookups.contacts).toBe(1);
    identity.reset();
    identity.applyFeed();
    await flush();
    expect(lookups.contacts).toBe(2);
  });

  it("does not want a relay list until a fetch starts", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, relayListWants } = harness([]);
    identity.setPubkey(PK);
    await flush();
    expect(relayListWants).toEqual([]);
    expect(lookups.relayList).toBe(0);
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(relayListWants).toEqual([PK]);
    expect(lookups.relayList).toBe(1);
  });

  it("looks up contacts again after the key is reapplied", async () => {
    lookups.contacts = 0;
    lookups.contactsEv = null;
    const { identity, settings } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    expect(lookups.contacts).toBe(1);
    identity.setPubkey(PK);
    await flush();
    expect(lookups.contacts).toBe(2);
  });

  it("does not fall back when contacts at time zero were seen", async () => {
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      lookups.contacts = 0;
      const { identity, settings } = harness(["wss://own.example.com"]);
      settings.feed = "follow";
      identity.setPubkey(PK);
      identity.applyContacts({
        id: "c0",
        pubkey: PK,
        created_at: 0,
        kind: 3,
        tags: [],
        content: "",
        sig: "s",
      });
      identity.applyFeed();
      await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS + 100);
      expect(lookups.contacts).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("does not look up twice when the key is reapplied during bootstrap", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, relayListWants } = harness([]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.setPubkey(PK);
    await expect(fetched).resolves.toEqual([]);
    expect(lookups.relayList).toBe(1);
    expect(relayListWants).toEqual([PK]);
  });

  it("does not touch feed authors when contacts land outside the follow feed", () => {
    const { identity, feedAuthors } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const before = feedAuthors.length;
    identity.applyContacts({
      id: "c1",
      pubkey: PK,
      created_at: 100,
      kind: 3,
      tags: [["p", "b".repeat(64)]],
      content: "",
      sig: "s",
    });
    expect(feedAuthors).toHaveLength(before);
  });
});
describe("IdentityControl without a busy listener", () => {
  it("fetches fine when no onImportBusy is wired", async () => {
    const { identity } = harness(["wss://own.example.com"], false);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("fetches fine without a hosted dep", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, settings } = harness([]);
    settings.pubkey = PK;
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(1);
  });
});

describe("IdentityControl bootstrap state and waiters", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
    lookups.relayList = 0;
    lookups.relayListEv = null;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    lookups.relayListEv = null;
    lookups.relayListGate = null;
  });

  it("runs lookup on a direct bootstrap from the initial state, only once", async () => {
    const { identity, settings } = harness([]);
    settings.pubkey = PK;
    await identity.bootstrapFromLookup(PK);
    expect(lookups.relayList).toBe(1);
    await identity.bootstrapFromLookup(PK);
    expect(lookups.relayList).toBe(1);
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(2);
  });

  it("clearPubkey before any bootstrap does not consume the bootstrap", async () => {
    const { identity } = harness([]);
    identity.clearPubkey();
    await identity.bootstrapFromLookup(PK);
    expect(lookups.relayList).toBe(1);
  });

  it("stop before any bootstrap does not consume the bootstrap", async () => {
    const { identity } = harness([]);
    identity.stop();
    await identity.bootstrapFromLookup(PK);
    expect(lookups.relayList).toBe(1);
  });

  it("setting a pubkey before any bootstrap does not consume the bootstrap", async () => {
    const { identity } = harness([]);
    identity.setPubkey(PK);
    await identity.bootstrapFromLookup(PK);
    expect(lookups.relayList).toBe(1);
  });

  it("releases import waiters when a list lands while bootstrap is running", async () => {
    let resolveLookup: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      resolveLookup = resolve;
    });
    const { identity, settings } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    const boot = identity.bootstrapFromLookup(PK);
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await flush();
    expect(settled).toBe(true);
    resolveLookup(null);
    await boot;
    await waiting;
  });

  it("holds import waiters while bootstrap is running and only a stale list lands", async () => {
    let resolveLookup: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      resolveLookup = resolve;
    });
    const { identity, settings } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.applyRelayList(listEv("ev2", 200, ["wss://listed.example.com"]));
    const boot = identity.bootstrapFromLookup(PK);
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    identity.applyRelayList(listEv("ev1", 100, ["wss://old.example.com"]));
    await flush();
    expect(settled).toBe(false);
    resolveLookup(null);
    await boot;
    await waiting;
    expect(settled).toBe(true);
  });

  it("a fetch joining a running bootstrap resolves with the lookup list", async () => {
    let resolveLookup: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      resolveLookup = resolve;
    });
    const { identity, relayListWants } = harness([]);
    identity.setPubkey(PK);
    const boot = identity.bootstrapFromLookup(PK);
    const fetched = identity.fetchReadRelays();
    expect(relayListWants).toEqual([PK]);
    expect(lookups.relayList).toBe(1);
    resolveLookup(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
    await boot;
  });

  it("ends bootstrap busy when the pubkey changes during the lookup", async () => {
    let resolveLookup: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      resolveLookup = resolve;
    });
    const { identity } = harness([]);
    const boot = identity.bootstrapFromLookup(PK);
    let settled = false;
    void identity.whenImportSettled().then(() => {
      settled = true;
    });
    identity.setPubkey("b".repeat(64));
    await flush();
    expect(settled).toBe(true);
    resolveLookup(null);
    await boot;
    await flush();
    expect(settled).toBe(true);
  });

  it("ignores a bootstrap lookup for the previous pubkey after switching", async () => {
    let resolveFirst: (ev: unknown) => void = () => {};
    let resolveSecond: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const { identity, settings, puts, listUpdates } = harness([]);
    identity.setPubkey(PK);
    const first = identity.fetchReadRelays();
    lookups.relayListGate = new Promise((resolve) => {
      resolveSecond = resolve;
    });
    const other = "b".repeat(64);
    identity.setPubkey(other);
    await expect(first).resolves.toEqual([]);
    const second = identity.fetchReadRelays();
    resolveFirst(listEv("ev-stale", 100, ["wss://stale.example.com"]));
    await flush();
    expect(puts).toEqual([]);
    expect(listUpdates).toEqual([]);
    expect(settings.relays).toEqual([]);
    resolveSecond({
      ...listEv("ev-other", 100, ["wss://other.example.com"]),
      pubkey: other,
    });
    await expect(second).resolves.toEqual(["wss://other.example.com"]);
    lookups.relayListGate = null;
    await flush();
  });

  it("an older list does not start a fetch by itself", async () => {
    const { identity, relayListWants } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const ev = listEv("ev2", 200, ["wss://listed.example.com"]);
    identity.applyRelayList(ev);
    identity.applyRelayList(listEv("ev1", 100, ["wss://old.example.com"]));
    expect(relayListWants).toEqual([]);
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });
});

describe("IdentityControl fetchReadRelays states", () => {
  beforeEach(() => vi.stubGlobal("window", globalThis));
  afterEach(() => vi.unstubAllGlobals());

  it("idle: setting a pubkey does not start a fetch and lists add no relays", async () => {
    const { identity, settings, relayListWants } = harness(["wss://own.example.com"]);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([]);
    identity.applyRelayList(ev);
    identity.applyRelayList(ev);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("no pubkey: fetch resolves empty, and setting a pubkey alone starts nothing", async () => {
    const { identity, relayListWants } = harness(["wss://own.example.com"]);
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([]);
    const fetched = identity.fetchReadRelays();
    expect(relayListWants).toEqual([PK]);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("awaiting: reset resolves empty so the same list returns on the next fetch", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.setPubkey(PK);
    const first = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(first).resolves.toEqual(["wss://listed.example.com"]);
    const pending = identity.fetchReadRelays();
    identity.reset();
    await expect(pending).resolves.toEqual([]);
    const again = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(again).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("awaiting: a second fetch keeps busy until the list lands", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const first = identity.fetchReadRelays();
    const second = identity.fetchReadRelays();
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(first).resolves.toEqual(["wss://listed.example.com"]);
    await expect(second).resolves.toEqual(["wss://listed.example.com"]);
    await waiting;
    expect(settled).toBe(true);
  });

  it("awaiting: stop resolves empty, and a later fetch starts again", async () => {
    const { identity, relayListWants } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const pending = identity.fetchReadRelays();
    identity.stop();
    await expect(pending).resolves.toEqual([]);
    const fetched = identity.fetchReadRelays();
    expect(relayListWants).toEqual([PK, PK]);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });
});

describe("IdentityControl mutation gaps", () => {
  it("does not bootstrap from lookup when relays are already on", async () => {
    lookups.relayList = 0;
    const { identity, settings } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    const fetched = identity.fetchReadRelays();
    await flush();
    expect(lookups.relayList).toBe(0);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("falls back to public authors outside the follow feed", () => {
    const { identity, settings, feedAuthors, retains, wants } = harness([]);
    settings.feed = "buzz";
    settings.pubkey = PK;
    identity.applyFeed();
    expect(feedAuthors).toEqual([null]);
    expect(retains).toEqual([]);
    expect(wants).toEqual([]);
  });
  it("rearms the contacts fallback timer on repeated applyFeed", async () => {
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      lookups.contacts = 0;
      lookups.contactsEv = null;
      const { identity, settings } = harness(["wss://own.example.com"]);
      settings.pubkey = PK;
      settings.feed = "follow";
      identity.applyFeed();
      await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS - 1000);
      identity.applyFeed();
      await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS - 1000);
      expect(lookups.contacts).toBe(0);
      await vi.advanceTimersByTimeAsync(1000);
      expect(lookups.contacts).toBe(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
describe("IdentityControl fetch settling", () => {
  it("clears busy and resolves empty when the pubkey disappears while awaiting", async () => {
    const { identity, settings, busy } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    const fetched = identity.fetchReadRelays();
    expect(busy.at(-1)).toBe(true);
    identity.clearPubkey();
    await expect(fetched).resolves.toEqual([]);
    expect(busy.at(-1)).toBe(false);
    await identity.whenImportSettled();
  });

  it("does not throw or add relays when a list arrives for a fixed relay set", async () => {
    const { identity, settings } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    const fetched = identity.fetchReadRelays();
    expect(() =>
      identity.applyRelayList(listEv("ev-fixed", 100, ["wss://listed.example.com"])),
    ).not.toThrow();
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);
  });
});
describe("IdentityControl fetch cancellation and timeout", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
    lookups.relayListGate = null;
    lookups.contactsGate = null;
    lookups.relayListEv = null;
    lookups.contactsEv = null;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("cancel resolves empty, clears the timeout, and a later fetch still works", async () => {
    vi.useFakeTimers();
    const { identity, relayListWants, busy } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.cancelImport();
    await expect(fetched).resolves.toEqual([]);
    expect(busy.at(-1)).toBe(false);
    const busyCount = busy.length;
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS + 1000);
    expect(busy.length).toBe(busyCount);
    const again = identity.fetchReadRelays();
    expect(relayListWants).toEqual([PK, PK]);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(again).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("cancel during the bootstrap lookup resolves empty and the late list is only stored", async () => {
    let release: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      release = resolve;
    });
    const { identity, settings, puts } = harness([]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    identity.cancelImport();
    await expect(fetched).resolves.toEqual([]);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    release(ev);
    await flush();
    expect(puts).toEqual(["ev1"]);
    expect(settings.relays).toEqual([]);
    lookups.relayListGate = null;
    const again = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(again).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("cancels an awaiting fetch when the pubkey disappears", async () => {
    const { identity, settings, relayListWants, busy } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    expect(relayListWants).toEqual([PK]);
    identity.clearPubkey();
    await expect(fetched).resolves.toEqual([]);
    expect(busy.at(-1)).toBe(false);
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([PK]);
    const again = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(again).resolves.toEqual(["wss://listed.example.com"]);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);
  });

  it("resolves empty when the relay list never arrives", async () => {
    vi.useFakeTimers();
    const { identity, settings, busy } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    const fetched = identity.fetchReadRelays();
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(fetched).resolves.toEqual([]);
    await waiting;
    expect(settled).toBe(true);
    expect(busy.at(-1)).toBe(false);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.applyRelayList(ev);
    expect(settings.relays).toEqual([{ url: "wss://own.example.com", on: true }]);
    const again = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(again).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("a stale list does not settle a fetch, which then times out empty", async () => {
    vi.useFakeTimers();
    const { identity, settings, relayListWants } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    const first = identity.fetchReadRelays();
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.applyRelayList(ev);
    await expect(first).resolves.toEqual(["wss://listed.example.com"]);
    const second = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev0", 90, ["wss://stale.example.com"]));
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
    await expect(second).resolves.toEqual([]);
    expect(relayListWants).toEqual([PK, PK]);
    const third = identity.fetchReadRelays();
    identity.applyRelayList(ev);
    await expect(third).resolves.toEqual(["wss://listed.example.com"]);
  });

  it("times out during bootstrap lookup and discards its late result", async () => {
    vi.useFakeTimers();
    let release: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      release = resolve;
    });
    lookups.relayList = 0;
    const { identity, settings, puts, busy } = harness([]);
    settings.pubkey = PK;
    const fetched = identity.fetchReadRelays();
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
    await expect(fetched).resolves.toEqual([]);
    expect(busy.at(-1)).toBe(false);
    let releaseSecond: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      releaseSecond = resolve;
    });
    const second = identity.fetchReadRelays();
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups.relayList).toBe(2);
    release(listEv("ev1", 100, ["wss://listed.example.com"]));
    await vi.advanceTimersByTimeAsync(0);
    expect(puts).toEqual([]);
    expect(settings.relays).toEqual([]);
    releaseSecond(null);
    lookups.relayListGate = null;
    await expect(second).resolves.toEqual([]);
  });

  it("a concurrent fetch does not extend the timeout", async () => {
    vi.useFakeTimers();
    const { identity, settings, busy } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    const first = identity.fetchReadRelays();
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS - 1000);
    const second = identity.fetchReadRelays();
    expect(busy.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(first).resolves.toEqual([]);
    await expect(second).resolves.toEqual([]);
    expect(busy.at(-1)).toBe(false);
  });

  it("applying a list clears the old fetch timer", async () => {
    vi.useFakeTimers();
    const { identity, settings, relayListWants, busy } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    const fetched = identity.fetchReadRelays();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await expect(fetched).resolves.toEqual(["wss://listed.example.com"]);
    const busyCount = busy.length;
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS + 1000);
    expect(busy.length).toBe(busyCount);
    const again = identity.fetchReadRelays();
    expect(relayListWants).toEqual([PK, PK]);
    identity.cancelImport();
    await expect(again).resolves.toEqual([]);
  });

  it("reset, stop and pubkey change each resolve empty and clear the timeout", async () => {
    vi.useFakeTimers();
    const actions: ((identity: IdentityControl) => void)[] = [
      (identity) => identity.reset(),
      (identity) => identity.stop(),
      (identity) => identity.setPubkey("b".repeat(64)),
      (identity) => identity.clearPubkey(),
    ];
    for (const act of actions) {
      const { identity, busy } = harness(["wss://own.example.com"]);
      identity.setPubkey(PK);
      const fetched = identity.fetchReadRelays();
      expect(busy.at(-1)).toBe(true);
      act(identity);
      await expect(fetched).resolves.toEqual([]);
      expect(busy.at(-1)).toBe(false);
      const busyCount = busy.length;
      await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS + 1000);
      expect(busy.length).toBe(busyCount);
    }
  });

  it("releases waiters when a lookup finishes after its generation was superseded", async () => {
    let release: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      release = resolve;
    });
    const { identity, settings, puts, busy } = harness([]);
    identity.setPubkey(PK);
    const fetched = identity.fetchReadRelays();
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await flush();
    identity.clearPubkey();
    await expect(fetched).resolves.toEqual([]);
    await flush();
    expect(settled).toBe(true);
    const busyBeforeRelease = busy.length;
    release(listEv("ev1", 100, ["wss://listed.example.com"]));
    await waiting;
    await flush();
    expect(busy.length).toBeGreaterThan(busyBeforeRelease);
    expect(busy.at(-1)).toBe(false);
    expect(puts).toEqual([]);
    expect(settings.relays).toEqual([]);
  });

  it("never uses lookup relays in hosted mode", async () => {
    lookups.relayList = 0;
    lookups.contacts = 0;
    const { identity, settings, busy, relayListWants } = harness([], true, true);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    expect(lookups.contacts).toBe(0);
    await expect(identity.fetchReadRelays()).resolves.toEqual([]);
    expect(lookups.relayList).toBe(0);
    expect(relayListWants).toEqual([PK]);
    expect(busy.at(-1)).toBe(false);
    await identity.whenImportSettled();
    identity.stop();
  });
  it("does not schedule the contacts fallback while hosted, even if hosted lifts later", async () => {
    vi.useFakeTimers();
    const state = { hosted: true };
    const { identity, settings } = harness(["wss://own.example.com"], true, () => state.hosted);
    settings.feed = "follow";
    settings.pubkey = PK;
    identity.applyFeed();
    state.hosted = false;
    await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS);
    expect(lookups.contacts).toBe(0);
    vi.useRealTimers();
  });

  it("does not run the contacts fallback lookup if hosted starts before it fires", async () => {
    vi.useFakeTimers();
    const state = { hosted: false };
    const { identity, settings } = harness(["wss://own.example.com"], true, () => state.hosted);
    settings.feed = "follow";
    settings.pubkey = PK;
    identity.applyFeed();
    state.hosted = true;
    await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS);
    expect(lookups.contacts).toBe(0);
    vi.useRealTimers();
  });
});
describe("IdentityControl contacts lookup cancellation", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
    lookups.contactsGate = null;
    lookups.contactsEv = null;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    lookups.contactsGate = null;
  });
  it("drops a contacts lookup that finishes after reset", async () => {
    let release: (ev: unknown) => void = () => {};
    lookups.contactsGate = new Promise((resolve) => {
      release = resolve;
    });
    const { identity, settings } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    identity.reset();
    release({
      id: "c1",
      pubkey: PK,
      created_at: 100,
      kind: 3,
      tags: [["p", "b".repeat(64)]],
      content: "",
      sig: "s",
    });
    await flush();
    expect(settings.followees).toBeUndefined();
  });

  it("drops a contacts lookup from before a clear and restore", async () => {
    let releaseFirst: (ev: unknown) => void = () => {};
    let releaseSecond: (ev: unknown) => void = () => {};
    lookups.contactsGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    const { identity, settings } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    identity.clearPubkey();
    lookups.contactsGate = new Promise((resolve) => {
      releaseSecond = resolve;
    });
    identity.setPubkey(PK);
    await flush();
    releaseFirst({
      id: "c1",
      pubkey: PK,
      created_at: 100,
      kind: 3,
      tags: [["p", "b".repeat(64)]],
      content: "",
      sig: "s",
    });
    await flush();
    expect(settings.followees).toBeUndefined();
    releaseSecond(null);
    lookups.contactsGate = null;
    await flush();
  });
});
