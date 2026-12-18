import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolLike } from "../core/pool";
import type { RelayListStore } from "../core/stores";
import type { NostrEvent } from "../types";
import { CONTACTS_FALLBACK_MS } from "../constants";
import { IdentityControl } from "./identity";
import type { ViewerState } from "./state";
import { flush } from "../test-helpers";

const lookups = vi.hoisted(() => ({
  contacts: 0,
  contactsEv: null as unknown,
  contactsGate: null as Promise<unknown> | null,
}));

vi.mock("../core/query", () => ({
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

function harness(relays: string[], hosted?: boolean | (() => boolean)) {
  const settings = {
    relays: relays.map((url) => ({ url, on: true })),
    positions: {},
  } as unknown as ViewerState;
  const wants: string[] = [];
  const retains: string[][] = [];
  const puts: string[] = [];
  const drops: number[] = [];
  const listUpdates: string[] = [];
  const feedAuthors: (string[] | null)[] = [];
  const identity = new IdentityControl({
    settings,
    pool: {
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
  });
  return {
    identity,
    settings,
    wants,
    retains,
    feedAuthors,
    puts,
    drops,
    listUpdates,
  };
}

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

describe("IdentityControl pubkey setting", () => {
  it("does not search lookup just because a pubkey was set", async () => {
    lookups.contacts = 0;
    const { identity } = harness([]);
    identity.setPubkey(PK);
    await flush();
    expect(lookups.contacts).toBe(0);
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

describe("IdentityControl fetch settling and clearing", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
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

describe("IdentityControl mutation gaps", () => {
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
describe("IdentityControl contacts fallback hosting", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
    lookups.contacts = 0;
    lookups.contactsGate = null;
    lookups.contactsEv = null;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("does not schedule the contacts fallback while hosted, even if hosted lifts later", async () => {
    vi.useFakeTimers();
    const state = { hosted: true };
    const { identity, settings } = harness(["wss://own.example.com"], () => state.hosted);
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
    const { identity, settings } = harness(["wss://own.example.com"], () => state.hosted);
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

  it("drops a contacts lookup from before switching away and back", async () => {
    let releaseFirst: (ev: unknown) => void = () => {};
    let releaseSecond: (ev: unknown) => void = () => {};
    lookups.contactsGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    const { identity, settings } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    identity.setPubkey("c".repeat(64));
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

  it("keeps a contacts lookup when the same pubkey is applied again", async () => {
    lookups.contacts = 0;
    let release: (ev: unknown) => void = () => {};
    lookups.contactsGate = new Promise((resolve) => {
      release = resolve;
    });
    const { identity, settings } = harness([]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    settings.relays = [{ url: "wss://own.example.com", on: true }];
    identity.setPubkey(PK);
    expect(lookups.contacts).toBe(1);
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
    expect(settings.followees).toEqual(["b".repeat(64)]);
    identity.stop();
  });
});
