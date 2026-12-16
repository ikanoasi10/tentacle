import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolLike } from "../core/pool";
import type { RelayListStore } from "../core/stores";
import type { NostrEvent } from "../types";
import { CONTACTS_FALLBACK_MS, ARMED_IMPORT_TIMEOUT_MS, RELAY_LIST_TIMEOUT_MS } from "../constants";
import { IdentityControl } from "./identity";
import type { Settings } from "./settings";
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

function harness(
  relays: string[],
  withBusy = true,
  hosted?: boolean | (() => boolean),
  relaysFixed?: boolean | (() => boolean),
) {
  const settings = {
    relays: relays.map((url) => ({ url, on: true })),
    positions: {},
  } as unknown as Settings;
  const adds: { url: string; manual: boolean }[] = [];
  const wants: string[] = [];
  const relayListWants: string[] = [];
  const retains: string[][] = [];
  const saves: number[] = [];
  const puts: string[] = [];
  const drops: number[] = [];
  const busy: boolean[] = [];
  const listUpdates: string[] = [];
  const feedAuthors: (string[] | null)[] = [];
  const followState = { available: true };
  const identity = new IdentityControl({
    settings,
    pool: {
      wantRelayList: (pk: string) => relayListWants.push(pk),
      wantContacts: (pk: string) => wants.push(pk),
      setFeedAuthors: (authors: string[] | null) => feedAuthors.push(authors),
    } as unknown as PoolLike,
    relayLists: { put: (ev: { id: string }) => puts.push(ev.id) } as unknown as RelayListStore,
    save: () => saves.push(1),
    addRelay: (url: string, manual?: boolean) => {
      adds.push({ url, manual: !!manual });
      const entry = settings.relays.find((r) => r.url === url);
      if (entry) {
        if (manual) entry.on = true;
      } else settings.relays.push({ url, on: true });
    },
    retainAuthors: (authors: Set<string>) => retains.push([...authors].sort()),
    dropBacklog: () => drops.push(1),
    followAvailable: () => followState.available,
    onRelayList: (pubkey: string) => listUpdates.push(pubkey),
    ...(hosted === undefined
      ? {}
      : { hosted: typeof hosted === "function" ? hosted : () => hosted }),
    ...(relaysFixed === undefined
      ? {}
      : { relaysFixed: typeof relaysFixed === "function" ? relaysFixed : () => relaysFixed }),
    ...(withBusy ? { onImportBusy: (b: boolean) => busy.push(b) } : {}),
  });
  return {
    identity,
    adds,
    settings,
    wants,
    relayListWants,
    retains,
    feedAuthors,
    followState,
    saves,
    puts,
    drops,
    busy,
    listUpdates,
  };
}

describe("IdentityControl importRelays", () => {
  it("does nothing without a pubkey", () => {
    const { identity, relayListWants, busy } = harness([]);
    identity.importRelays();
    expect(relayListWants).toEqual([]);
    expect(busy).toEqual([]);
  });

  it("imports as manual with a pubkey and reports busy", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = listEv("ev1", 100, ["wss://listed.example.com"]);
    const { identity, settings, adds, relayListWants, busy, listUpdates } = harness([]);
    settings.pubkey = PK;
    identity.importRelays();
    expect(relayListWants).toEqual([PK]);
    expect(busy).toEqual([true, true]);
    await flush();
    expect(lookups.relayList).toBe(1);
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: true }]);
    expect(listUpdates).toEqual([PK]);
    expect(busy.at(-1)).toBe(false);
    lookups.relayListEv = null;
  });
});

describe("IdentityControl relay list notification", () => {
  it("notifies for a list that adds no relays and is not the user's own", () => {
    const { identity, adds, listUpdates } = harness(["wss://own.example.com"]);
    identity.applyRelayList({
      ...listEv("ev-other", 100, []),
      pubkey: "b".repeat(64),
    });
    expect(adds).toEqual([]);
    expect(listUpdates).toEqual(["b".repeat(64)]);
  });
});

describe("IdentityControl relay list import", () => {
  it("holds whenImportSettled until the relay list lands", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    await identity.whenImportSettled();
    identity.beginImport();
    identity.setPubkey(PK);
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await waiting;
    expect(settled).toBe(true);
  });

  it("reapplies the same list by hand on a manual import and consumes the flag", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);

    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(ev);
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: true }]);

    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(ev);
    expect(adds).toEqual([
      { url: "wss://listed.example.com", manual: true },
      { url: "wss://listed.example.com", manual: true },
    ]);

    const newer = listEv("ev2", 200, ["wss://other.example.com"]);
    identity.applyRelayList(newer);
    expect(adds.at(-1)).toEqual({ url: "wss://other.example.com", manual: false });

    identity.applyRelayList(newer);
    expect(adds).toHaveLength(3);
  });

  it("searches lookup again on a repeated manual import with no relays", async () => {
    lookups.relayList = 0;
    const { identity, adds } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    await flush();
    expect(lookups.relayList).toBe(1);

    identity.beginImport();
    identity.setPubkey(PK);
    await flush();
    expect(lookups.relayList).toBe(2);

    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: true }]);
  });

  it("skips local relays on an automatic import but keeps them on a manual import", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(
      listEv("ev1", 100, ["ws://127.0.0.1:7777", "wss://listed.example.com"]),
    );
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: false }]);

    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(
      listEv("ev2", 200, ["ws://127.0.0.1:7777", "wss://listed.example.com"]),
    );
    expect(adds).toEqual([
      { url: "wss://listed.example.com", manual: false },
      { url: "ws://127.0.0.1:7777", manual: true },
      { url: "wss://listed.example.com", manual: true },
    ]);
  });

  it("keeps local relays when a manual import list arrives after the timeout", async () => {
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      const { identity, adds } = harness(["wss://own.example.com"]);
      identity.beginImport();
      identity.setPubkey(PK);
      await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
      identity.applyRelayList(
        listEv("ev1", 100, ["ws://127.0.0.1:7777", "wss://listed.example.com"]),
      );
      expect(adds).toEqual([
        { url: "ws://127.0.0.1:7777", manual: false },
        { url: "wss://listed.example.com", manual: false },
      ]);
      identity.applyRelayList(listEv("ev2", 200, ["ws://192.168.1.1:7777"]));
      expect(adds).toHaveLength(2);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("does not allow local relays before any manual import or after cancelling one", () => {
    const first = harness(["wss://own.example.com"]);
    first.settings.pubkey = PK;
    first.identity.applyRelayList(listEv("ev1", 100, ["ws://127.0.0.1:7777"]));
    expect(first.adds).toEqual([]);

    const second = harness(["wss://own.example.com"]);
    second.settings.pubkey = PK;
    second.identity.beginImport();
    second.identity.cancelImport();
    second.identity.applyRelayList(listEv("ev1", 100, ["ws://127.0.0.1:7777"]));
    expect(second.adds).toEqual([]);
  });

  it("drops the local allowance on a pubkey change but keeps it for the same pubkey", async () => {
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      const changed = harness(["wss://own.example.com"]);
      changed.identity.beginImport();
      changed.identity.setPubkey(PK);
      await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
      const other = "b".repeat(64);
      changed.identity.setPubkey(other);
      changed.identity.applyRelayList({
        ...listEv("ev1", 100, ["ws://127.0.0.1:7777", "wss://listed.example.com"]),
        pubkey: other,
      });
      expect(changed.adds).toEqual([{ url: "wss://listed.example.com", manual: false }]);

      const same = harness(["wss://own.example.com"]);
      same.identity.beginImport();
      same.identity.setPubkey(PK);
      await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
      same.identity.setPubkey(PK);
      same.identity.applyRelayList(listEv("ev1", 100, ["ws://127.0.0.1:7777"]));
      expect(same.adds).toEqual([{ url: "ws://127.0.0.1:7777", manual: false }]);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("drops the local allowance on reset unless a manual import is armed", async () => {
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      const idle = harness(["wss://own.example.com"]);
      idle.identity.beginImport();
      idle.identity.setPubkey(PK);
      await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
      idle.identity.reset();
      idle.identity.applyRelayList(listEv("ev1", 100, ["ws://127.0.0.1:7777"]));
      expect(idle.adds).toEqual([]);

      const armed = harness(["wss://own.example.com"]);
      armed.identity.beginImport();
      armed.identity.reset();
      armed.identity.setPubkey(PK);
      await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
      armed.identity.applyRelayList(listEv("ev1", 100, ["ws://127.0.0.1:7777"]));
      expect(armed.adds).toEqual([{ url: "ws://127.0.0.1:7777", manual: false }]);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("counts a revived relay as imported on a manual import", () => {
    const { identity, settings } = harness(["wss://listed.example.com"]);
    settings.relays[0].on = false;
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);

    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(ev);
    expect(settings.relays).toEqual([{ url: "wss://listed.example.com", on: true }]);
  });
});

describe("IdentityControl pubkey change and reset", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("accepts the new pubkey's older relay list after a pubkey change", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev2", 200, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: false }]);
    const other = "b".repeat(64);
    identity.setPubkey(other);
    identity.applyRelayList({
      id: "ev1",
      pubkey: other,
      created_at: 100,
      kind: 10002,
      tags: [["r", "wss://other.example.com"]],
      content: "",
      sig: "s",
    });
    expect(adds.at(-1)).toEqual({ url: "wss://other.example.com", manual: false });
  });

  it("releases import waiters on reset", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.setPubkey(PK);
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    identity.reset();
    await waiting;
    expect(settled).toBe(true);
  });
});

describe("IdentityControl pubkey bootstrap", () => {
  it("searches lookup relays when no relay is on, fetches via relays otherwise", () => {
    const none = harness([]);
    none.identity.beginImport();
    none.identity.setPubkey(PK);

    const some = harness(["wss://own.example.com"]);
    some.identity.beginImport();
    some.identity.setPubkey(PK);
    expect(some.relayListWants).toEqual([PK]);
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
  it("does not apply an older list even when its id sorts first", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev2", 200, ["wss://other.example.com"]));
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://other.example.com", manual: false }]);
  });

  it("applies a same-timestamp list whose id sorts first", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev2", 200, ["wss://other.example.com"]));
    identity.applyRelayList(listEv("ev1", 200, ["wss://listed.example.com"]));
    expect(adds).toEqual([
      { url: "wss://other.example.com", manual: false },
      { url: "wss://listed.example.com", manual: false },
    ]);
  });

  it("does not reapply a same-timestamp list with a different id by hand", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev2", 200, ["wss://other.example.com"]));
    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev9", 200, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://other.example.com", manual: false }]);
  });

  it("does not reapply an older list with the same id by hand", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev2", 200, ["wss://other.example.com"]));
    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev2", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://other.example.com", manual: false }]);
  });
});

describe("IdentityControl import settling and clearing", () => {
  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not settle or disarm a manual import on a stale list", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const ev = listEv("ev2", 200, ["wss://listed.example.com"]);
    identity.applyRelayList(ev);

    identity.beginImport();
    identity.applyRelayList(listEv("ev1", 100, ["wss://other.example.com"]));

    identity.setPubkey(PK);
    identity.applyRelayList(ev);
    expect(adds.at(-1)).toEqual({ url: "wss://listed.example.com", manual: true });
  });

  it("beginImport during an awaiting import keeps awaiting and arms manual", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.beginImport();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: true }]);
  });

  it("clearPubkey drops the pubkey and followees and empties the feed", () => {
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
    identity.clearPubkey();
    expect(settings.pubkey).toBeUndefined();
    expect(settings.followees).toBeUndefined();
    expect(feedAuthors.at(-1)).toEqual([]);
    expect(retains.at(-1)).toEqual([]);
    identity.stop();
  });

  it("falls back to public authors when follow is unavailable", () => {
    const { identity, settings, retains, feedAuthors, followState } = harness([
      "wss://own.example.com",
    ]);
    settings.feed = "follow";
    followState.available = false;
    identity.applyFeed();
    expect(feedAuthors).toEqual([null]);
    expect(retains).toEqual([]);
    identity.stop();
  });

  it("does not sweep from the contacts fallback after leaving the follow feed", async () => {
    lookups.contacts = 0;
    vi.stubGlobal("window", globalThis);
    vi.useFakeTimers();
    try {
      const { identity, settings, retains, feedAuthors } = harness(["wss://own.example.com"]);
      settings.feed = "follow";
      identity.beginImport();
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
  it("ignores relay lists when no pubkey is set or for another pubkey", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([]);

    identity.beginImport();
    identity.setPubkey(PK);
    const other = { ...listEv("ev2", 200, ["wss://other.example.com"]), pubkey: "d".repeat(64) };
    identity.applyRelayList(other);
    expect(adds).toEqual([]);
  });

  it("applies a relay list outside an awaiting import", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    identity.applyRelayList(listEv("ev2", 200, ["wss://other.example.com"]));
    expect(adds).toHaveLength(2);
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
    const { identity, settings, adds } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    await flush();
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
    identity.applyRelayList(ev);
    expect(adds).toHaveLength(2);
    identity.applyContacts(contacts);
    expect(settings.followees).toEqual(["b".repeat(64)]);
    await identity.bootstrapFromLookup(PK);
    expect(lookups.relayList).toBe(2);
  });

  it("keeps an armed manual import across reset, and only an armed one", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.applyRelayList(ev);

    identity.reset();
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev2", 200, ["wss://other.example.com"]));
    expect(adds.at(-1)).toEqual({ url: "wss://other.example.com", manual: false });

    identity.beginImport();
    identity.reset();
    identity.setPubkey(PK);
    identity.applyRelayList(ev);
    expect(adds.at(-1)).toEqual({ url: "wss://listed.example.com", manual: true });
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
    const { identity, settings, saves } = harness(["wss://own.example.com"]);
    expect(identity.setPubkey("not-a-key")).toBe(false);
    expect(identity.setPubkey(`x${PK}`)).toBe(false);
    expect(identity.setPubkey(`${PK}x`)).toBe(false);
    expect(settings.pubkey).toBeUndefined();
    expect(identity.setPubkey(`  ${PK}  `)).toBe(true);
    expect(settings.pubkey).toBe(PK);
    expect(saves).toHaveLength(1);
  });

  it("saves on clearPubkey and stores every relay list it sees", () => {
    const { identity, saves, puts } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList({ ...listEv("other", 100, []), pubkey: "d".repeat(64) });
    expect(puts).toEqual(["other"]);
    const before = saves.length;
    identity.clearPubkey();
    expect(saves.length).toBe(before + 1);
  });

  it("drops the backlog and empties the feed with no pubkey in follow mode", () => {
    const { identity, settings, feedAuthors, retains, drops } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    identity.applyFeed();
    expect(drops).toHaveLength(1);
    expect(feedAuthors.at(-1)).toEqual([]);
    expect(retains.at(-1)).toEqual([]);
  });

  it("feeds cached followees plus the pubkey itself, deduplicated", () => {
    const { identity, settings, feedAuthors, retains } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    settings.pubkey = PK;
    settings.followees = ["b".repeat(64), PK];
    identity.applyFeed();
    expect(feedAuthors.at(-1)).toEqual(["b".repeat(64), PK]);
    expect(retains.at(-1)).toEqual(["b".repeat(64), PK].sort());
  });

  it("applies a relay list found by the bootstrap lookup", async () => {
    lookups.relayListEv = listEv("ev1", 100, ["wss://listed.example.com"]);
    const { identity, adds } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    await flush();
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: true }]);
  });

  it("settles a repeated import when a list at time zero arrives", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev0", 0, ["wss://listed.example.com"]));
    identity.beginImport();
    identity.setPubkey(PK);
    await identity.bootstrapFromLookup(PK);
  });

  it("saves when contacts land and when the lookup sweep settles", async () => {
    const { identity, settings, saves } = harness(["wss://own.example.com"]);
    settings.feed = "follow";
    identity.setPubkey(PK);
    const before = saves.length;
    identity.applyContacts({
      id: "c1",
      pubkey: PK,
      created_at: 100,
      kind: 3,
      tags: [["p", "b".repeat(64)]],
      content: "",
      sig: "s",
    });
    expect(saves.length).toBe(before + 1);

    const second = harness([]);
    second.settings.feed = "follow";
    second.identity.setPubkey(PK);
    await flush();
    expect(second.settings.followees).toEqual([]);
    expect(second.saves.length).toBeGreaterThan(1);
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
  it("reports busy from pubkey set until the relay list lands", () => {
    const { identity, busy } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.setPubkey(PK);
    expect(busy).toEqual([true]);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(busy).toEqual([true, false]);
  });

  it("reports busy during the bootstrap lookup and settles after it", async () => {
    lookups.relayListEv = null;
    const { identity, busy } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    expect(busy).toEqual([true, true]);
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await flush();
    await waiting;
    expect(settled).toBe(true);
    expect(busy.at(-1)).toBe(false);
  });

  it("stop ends an awaiting import, releases waiters and reports idle", async () => {
    const { identity, busy, adds } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.setPubkey(PK);
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    identity.stop();
    await waiting;
    expect(settled).toBe(true);
    expect(busy.at(-1)).toBe(false);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: false }]);
  });

  it("clearPubkey during the bootstrap lookup reports idle and ignores the result", async () => {
    lookups.relayListEv = listEv("ev1", 100, ["wss://listed.example.com"]);
    const { identity, adds } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    identity.clearPubkey();
    await flush();
    expect(adds).toEqual([]);
    lookups.relayListEv = null;
  });

  it("stop during the bootstrap lookup reports idle", async () => {
    lookups.relayListEv = null;
    const { identity, busy } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    identity.stop();
    expect(busy.at(-1)).toBe(false);
    await flush();
    expect(busy.at(-1)).toBe(false);
  });

  it("importRelays during the bootstrap lookup keeps busy until it settles", async () => {
    lookups.relayListEv = null;
    const { identity, busy, settings } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    settings.pubkey = PK;
    identity.importRelays();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(busy.at(-1)).toBe(true);
    await flush();
    expect(busy.at(-1)).toBe(false);
  });

  it("a second manual import looks up again after the first settles", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, settings } = harness([]);
    settings.pubkey = PK;
    identity.importRelays();
    await flush();
    expect(lookups.relayList).toBe(1);
    identity.importRelays();
    await flush();
    expect(lookups.relayList).toBe(2);
  });

  it("manual import during the bootstrap lookup does not look up twice", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, settings } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    settings.pubkey = PK;
    identity.importRelays();
    await flush();
    expect(lookups.relayList).toBe(1);
  });

  it("clearing the pubkey during the lookup lets a later import look up", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, settings } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    identity.clearPubkey();
    await flush();
    settings.pubkey = PK;
    identity.importRelays();
    await flush();
    expect(lookups.relayList).toBe(2);
  });

  it("reset during a non-manual awaiting import drops to idle", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.reset();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: false }]);
  });

  it("does not apply a relay list stamped before any real event", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("a", -1, ["wss://listed.example.com"]));
    expect(adds).toEqual([]);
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

  it("does not want a relay list before manual import is armed", async () => {
    lookups.relayList = 0;
    const { identity, relayListWants } = harness([]);
    identity.setPubkey(PK);
    await flush();
    expect(relayListWants).toEqual([]);
    expect(lookups.relayList).toBe(0);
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
    const { identity } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    identity.setPubkey(PK);
    await flush();
    expect(lookups.relayList).toBe(1);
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
  it("imports fine when no onImportBusy is wired", () => {
    const { identity, adds } = harness(["wss://own.example.com"], false);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: false }]);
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

  it("runs lookup on a direct bootstrap from the initial state", async () => {
    const { identity } = harness([]);
    await identity.bootstrapFromLookup(PK);
    expect(lookups.relayList).toBe(1);
    await identity.bootstrapFromLookup(PK);
    expect(lookups.relayList).toBe(1);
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

  it("holds import waiters while bootstrap is running even if a list lands", async () => {
    let resolveLookup: (ev: unknown) => void = () => {};
    lookups.relayListEv = new Promise((resolve) => {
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
    expect(settled).toBe(false);
    resolveLookup(null);
    await boot;
    await waiting;
    expect(settled).toBe(true);
  });

  it("settles awaiting import when an older list arrives, back to armed", async () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev2", 200, ["wss://listed.example.com"]));
    expect(adds).toHaveLength(1);
    identity.beginImport();
    identity.setPubkey(PK);
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    identity.applyRelayList(listEv("ev1", 100, ["wss://old.example.com"]));
    await waiting;
    expect(settled).toBe(true);
    expect(adds).toHaveLength(1);
    identity.applyRelayList(listEv("ev2", 200, ["wss://listed.example.com"]));
    expect(adds).toHaveLength(2);
    expect(adds.at(-1)).toEqual({ url: "wss://listed.example.com", manual: true });
  });

  it("settles an awaiting import back to armed when bootstrap is already running", async () => {
    let resolveLookup: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      resolveLookup = resolve;
    });
    const { identity, relayListWants } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([PK]);
    await identity.bootstrapFromLookup(PK);
    identity.resumeImport();
    expect(relayListWants).toEqual([PK, PK]);
    resolveLookup(null);
    lookups.relayListGate = null;
    await flush();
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
    const { identity, puts, listUpdates, adds } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    lookups.relayListGate = new Promise((resolve) => {
      resolveSecond = resolve;
    });
    identity.setPubkey("b".repeat(64));
    resolveFirst(listEv("ev-stale", 100, ["wss://stale.example.com"]));
    await flush();
    expect(puts).toEqual([]);
    expect(listUpdates).toEqual([]);
    expect(adds).toEqual([]);
    resolveSecond(null);
    lookups.relayListGate = null;
    await flush();
  });

  it("does not arm an idle import when an older list arrives", () => {
    const { identity, relayListWants } = harness(["wss://own.example.com"]);
    identity.setPubkey(PK);
    identity.applyRelayList(listEv("ev2", 200, ["wss://listed.example.com"]));
    identity.applyRelayList(listEv("ev1", 100, ["wss://old.example.com"]));
    identity.resumeImport();
    expect(relayListWants).toEqual([]);
  });

  it("resumes an import armed by beginImport", () => {
    const { identity, settings, relayListWants } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.beginImport();
    identity.resumeImport();
    expect(relayListWants).toEqual([PK]);
  });

  it("resumes a manual import kept armed across reset", () => {
    const { identity, relayListWants } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([PK]);
    identity.reset();
    identity.resumeImport();
    expect(relayListWants).toEqual([PK, PK]);
  });
});

describe("IdentityControl manualArmed states", () => {
  beforeEach(() => vi.stubGlobal("window", globalThis));
  afterEach(() => vi.unstubAllGlobals());

  it("idle: setting a pubkey does not start an import and lists apply as non-manual", () => {
    const { identity, adds, relayListWants } = harness(["wss://own.example.com"]);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([]);
    identity.applyRelayList(ev);
    identity.applyRelayList(ev);
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: false }]);
  });

  it("armed: beginImport alone waits, then setting a pubkey starts the import", () => {
    const { identity, relayListWants } = harness(["wss://own.example.com"]);
    identity.beginImport();
    expect(relayListWants).toEqual([]);
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([PK]);
  });

  it("awaiting: reset keeps the manual import armed so the same list reapplies", () => {
    const { identity, adds } = harness(["wss://own.example.com"]);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);
    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(ev);
    identity.beginImport();
    identity.setPubkey(PK);
    identity.reset();
    identity.applyRelayList(ev);
    expect(adds).toEqual([
      { url: "wss://listed.example.com", manual: true },
      { url: "wss://listed.example.com", manual: true },
    ]);
  });

  it("awaiting: beginImport again keeps the import busy until the list lands", async () => {
    const { identity } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.setPubkey(PK);
    identity.beginImport();
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    await waiting;
    expect(settled).toBe(true);
  });

  it("armed: stop keeps the import armed so setting a pubkey starts it", () => {
    const { identity, relayListWants } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.stop();
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([PK]);
  });
});

describe("IdentityControl mutation gaps", () => {
  it("does not bootstrap from lookup when relays are already on", async () => {
    lookups.relayList = 0;
    const { identity, settings } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.importRelays();
    await flush();
    expect(lookups.relayList).toBe(0);
  });

  it("sets empty feed authors in follow mode without a pubkey", () => {
    const { identity, settings, feedAuthors } = harness([]);
    settings.feed = "follow";
    identity.applyFeed();
    expect(feedAuthors).toEqual([[]]);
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

describe("IdentityControl import settling", () => {
  it("clears busy when the pubkey disappears while awaiting", async () => {
    const { identity, settings, busy } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.importRelays();
    expect(busy.at(-1)).toBe(true);
    identity.clearPubkey();
    expect(busy.at(-1)).toBe(false);
    await identity.whenImportSettled();
  });

  it("does not throw when addRelay rejects a fixed relay set", () => {
    const { identity, settings } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.beginImport();
    const deps = (identity as unknown as { deps: { addRelay: unknown } }).deps;
    deps.addRelay = () => {
      throw new Error("fixed");
    };
    expect(() =>
      identity.applyRelayList(listEv("ev-fixed", 100, ["wss://listed.example.com"])),
    ).not.toThrow();
  });
});

describe("IdentityControl import cancellation and timeout", () => {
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

  it("cancels an armed import when the pubkey disappears", () => {
    const { identity, relayListWants, busy } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.clearPubkey();
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([]);
    expect(busy.at(-1)).toBe(false);
  });

  it("cancels an awaiting import when the pubkey disappears", () => {
    const { identity, adds, relayListWants, busy } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([PK]);
    identity.clearPubkey();
    expect(busy.at(-1)).toBe(false);
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([PK]);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: false }]);
  });

  it("settles an import whose relay list never arrives", async () => {
    vi.useFakeTimers();
    const { identity, settings, busy, adds } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.importRelays();
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(settled).toBe(true);
    expect(busy.at(-1)).toBe(false);
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: false }]);
    vi.useRealTimers();
  });

  it("expires an armed import left by a stale list, and resumes an armed import on reconnect", async () => {
    vi.useFakeTimers();
    const { identity, settings, relayListWants } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.importRelays();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    identity.importRelays();
    identity.applyRelayList(listEv("ev0", 90, ["wss://stale.example.com"]));
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
    identity.resumeImport();
    expect(relayListWants).toEqual([PK, PK]);
    identity.beginImport();
    identity.resumeImport();
    expect(relayListWants).toEqual([PK, PK, PK]);
    vi.useRealTimers();
  });

  it("times out during bootstrap lookup and discards its late result", async () => {
    vi.useFakeTimers();
    let release: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      release = resolve;
    });
    lookups.relayList = 0;
    const { identity, settings, adds, busy } = harness([]);
    settings.pubkey = PK;
    identity.importRelays();
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
    expect(busy.at(-1)).toBe(false);
    let releaseSecond: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      releaseSecond = resolve;
    });
    identity.importRelays();
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups.relayList).toBe(2);
    release(listEv("ev1", 100, ["wss://listed.example.com"]));
    await vi.advanceTimersByTimeAsync(0);
    expect(adds).toEqual([]);
    releaseSecond(null);
    lookups.relayListGate = null;
    lookups.relayListEv = null;
    vi.useRealTimers();
  });

  it("expires a login-waiting armed import", async () => {
    vi.useFakeTimers();
    const { identity, relayListWants } = harness(["wss://own.example.com"]);
    identity.beginImport();
    await vi.advanceTimersByTimeAsync(ARMED_IMPORT_TIMEOUT_MS);
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([]);
    vi.useRealTimers();
  });

  it("rearming an import restarts its timeout", async () => {
    vi.useFakeTimers();
    const { identity, settings, busy } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.importRelays();
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS - 1000);
    identity.importRelays();
    await vi.advanceTimersByTimeAsync(1000);
    expect(busy.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS - 1000);
    expect(busy.at(-1)).toBe(false);
    vi.useRealTimers();
  });

  it("never uses lookup relays when relays are fixed by attribute", async () => {
    lookups.relayList = 0;
    lookups.contacts = 0;
    const { identity, settings } = harness([], true, false, true);
    settings.pubkey = PK;
    settings.feed = "follow";
    identity.importRelays();
    identity.applyFeed();
    await flush();
    expect(lookups.relayList).toBe(0);
    expect(lookups.contacts).toBe(0);
  });

  it("works without hosted or relaysFixed deps", async () => {
    lookups.relayList = 0;
    lookups.relayListEv = null;
    const { identity, settings } = harness([]);
    settings.pubkey = PK;
    identity.importRelays();
    await flush();
    expect(lookups.relayList).toBe(1);
  });

  it("beginImport while awaiting does not extend the timeout", async () => {
    vi.useFakeTimers();
    const { identity, settings, busy } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.importRelays();
    identity.beginImport();
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
    expect(busy.at(-1)).toBe(false);
    vi.useRealTimers();
  });

  it("applying a list and cancelling clear the old import timer", async () => {
    vi.useFakeTimers();
    const { identity, settings, relayListWants, busy } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.importRelays();
    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    const busyCount = busy.length;
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS + 1000);
    expect(busy.length).toBe(busyCount);
    identity.beginImport();
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS + 1000);
    identity.resumeImport();
    expect(relayListWants).toEqual([PK, PK]);
    identity.cancelImport();
    identity.beginImport();
    await vi.advanceTimersByTimeAsync(ARMED_IMPORT_TIMEOUT_MS - 1000);
    identity.resumeImport();
    expect(relayListWants).toEqual([PK, PK, PK]);
    vi.useRealTimers();
  });

  it("releases waiters when a lookup finishes after its generation was superseded", async () => {
    let release: (ev: unknown) => void = () => {};
    lookups.relayListGate = new Promise((resolve) => {
      release = resolve;
    });
    const { identity, adds, busy } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    let settled = false;
    const waiting = identity.whenImportSettled().then(() => {
      settled = true;
    });
    await flush();
    identity.clearPubkey();
    await flush();
    expect(settled).toBe(true);
    const busyBeforeRelease = busy.length;
    release(listEv("ev1", 100, ["wss://listed.example.com"]));
    await waiting;
    await flush();
    expect(busy.length).toBeGreaterThan(busyBeforeRelease);
    expect(busy.at(-1)).toBe(false);
    expect(adds).toEqual([]);
  });

  it("never uses lookup relays in hosted mode", async () => {
    lookups.relayList = 0;
    lookups.contacts = 0;
    const { identity, settings, busy } = harness([], true, true);
    settings.feed = "follow";
    identity.setPubkey(PK);
    await flush();
    expect(lookups.contacts).toBe(0);
    identity.importRelays();
    await flush();
    expect(lookups.relayList).toBe(0);
    expect(busy.at(-1)).toBe(false);
    await identity.whenImportSettled();
  });

  it("does not schedule the contacts fallback while hosted, even if hosted lifts later", async () => {
    vi.useFakeTimers();
    const state = { hosted: true };
    const { identity, settings } = harness(
      ["wss://own.example.com"],
      true,
      () => state.hosted,
      false,
    );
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
    const { identity, settings } = harness(
      ["wss://own.example.com"],
      true,
      () => state.hosted,
      false,
    );
    settings.feed = "follow";
    settings.pubkey = PK;
    identity.applyFeed();
    state.hosted = true;
    await vi.advanceTimersByTimeAsync(CONTACTS_FALLBACK_MS);
    expect(lookups.contacts).toBe(0);
    vi.useRealTimers();
  });

  it("an armed import timeout before any bootstrap does not consume the bootstrap", async () => {
    vi.useFakeTimers();
    lookups.relayList = 0;
    const { identity } = harness([]);
    identity.beginImport();
    await vi.advanceTimersByTimeAsync(ARMED_IMPORT_TIMEOUT_MS);
    await identity.bootstrapFromLookup(PK);
    expect(lookups.relayList).toBe(1);
    vi.useRealTimers();
  });

  it("cancelling an armed import clears its timeout", async () => {
    vi.useFakeTimers();
    const { identity, busy } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.cancelImport();
    const busyCount = busy.length;
    await vi.advanceTimersByTimeAsync(ARMED_IMPORT_TIMEOUT_MS + 1000);
    expect(busy.length).toBe(busyCount);
    vi.useRealTimers();
  });

  it("reset rearms the armed import timeout, and only when armed", async () => {
    vi.useFakeTimers();
    const { identity, relayListWants, busy } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.reset();
    await vi.advanceTimersByTimeAsync(ARMED_IMPORT_TIMEOUT_MS);
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([]);

    const idle = harness(["wss://own.example.com"]);
    idle.identity.reset();
    const busyCount = idle.busy.length;
    await vi.advanceTimersByTimeAsync(ARMED_IMPORT_TIMEOUT_MS + 1000);
    expect(idle.busy.length).toBe(busyCount);
    expect(busy.at(-1)).toBe(false);
    vi.useRealTimers();
  });

  it("setting a pubkey on an armed import arms the relay list timeout", async () => {
    vi.useFakeTimers();
    const { identity, busy } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.setPubkey(PK);
    expect(busy.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS);
    expect(busy.at(-1)).toBe(false);
    await identity.whenImportSettled();
    vi.useRealTimers();
  });

  it("stop rearms the armed import timeout, and only when armed", async () => {
    vi.useFakeTimers();
    const { identity, relayListWants } = harness(["wss://own.example.com"]);
    identity.beginImport();
    identity.stop();
    await vi.advanceTimersByTimeAsync(ARMED_IMPORT_TIMEOUT_MS);
    identity.setPubkey(PK);
    expect(relayListWants).toEqual([]);

    const idle = harness(["wss://own.example.com"]);
    idle.identity.stop();
    const busyCount = idle.busy.length;
    await vi.advanceTimersByTimeAsync(ARMED_IMPORT_TIMEOUT_MS + 1000);
    expect(idle.busy.length).toBe(busyCount);
    vi.useRealTimers();
  });

  it("stop clears the awaiting import timeout", async () => {
    vi.useFakeTimers();
    const { identity, settings, busy } = harness(["wss://own.example.com"]);
    settings.pubkey = PK;
    identity.importRelays();
    identity.stop();
    const busyCount = busy.length;
    await vi.advanceTimersByTimeAsync(RELAY_LIST_TIMEOUT_MS + 1000);
    expect(busy.length).toBe(busyCount);
    vi.useRealTimers();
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
