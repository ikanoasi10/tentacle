import { describe, expect, it, vi } from "vitest";
import { t } from "../core/i18n";
import type { PoolLike } from "../core/pool";
import type { RelayListStore } from "../core/stores";
import type { NostrEvent } from "../types";
import { IdentityControl } from "./identity";
import type { Settings } from "./settings";

vi.mock("../core/query", () => ({
  fetchRelayListViaLookup: async () => null,
  fetchContactsViaLookup: async () => null,
}));

const PK = "a".repeat(64);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

function harness(relays: string[]) {
  const settings = {
    v: 2,
    relays: relays.map((url) => ({ url, on: true })),
    positions: {},
  } as unknown as Settings;
  const notes: string[] = [];
  const adds: { url: string; manual: boolean }[] = [];
  const identity = new IdentityControl({
    settings,
    pool: {
      wantRelayList: () => {},
      wantContacts: () => {},
      setFeedAuthors: () => {},
    } as unknown as PoolLike,
    relayLists: { put: () => {} } as unknown as RelayListStore,
    save: () => {},
    addRelay: (url: string, manual?: boolean) => {
      adds.push({ url, manual: !!manual });
      const entry = settings.relays.find((r) => r.url === url);
      if (entry) {
        if (manual) entry.on = true;
      } else settings.relays.push({ url, on: true });
    },
    importNote: (text: string) => notes.push(text),
    retainAuthors: () => {},
    dropBacklog: () => {},
  });
  return { identity, notes, adds, settings };
}

describe("IdentityControl relay list import", () => {
  it("reapplies the same list by hand on a manual import and consumes the flag", () => {
    const { identity, notes, adds } = harness(["wss://own.example.com"]);
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);

    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(ev);
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: true }]);
    expect(notes.at(-1)).toBe(t().imported);

    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(ev);
    expect(adds).toEqual([
      { url: "wss://listed.example.com", manual: true },
      { url: "wss://listed.example.com", manual: true },
    ]);
    expect(notes.at(-1)).toBe(t().noNewRelays);

    const newer = listEv("ev2", 200, ["wss://other.example.com"]);
    identity.applyRelayList(newer);
    expect(adds.at(-1)).toEqual({ url: "wss://other.example.com", manual: false });

    identity.applyRelayList(newer);
    expect(adds).toHaveLength(3);
  });

  it("settles a repeated import with no relays and consumes the manual flag", async () => {
    const { identity, notes, adds } = harness([]);
    identity.beginImport();
    identity.setPubkey(PK);
    await sleep(20);
    expect(notes.at(-1)).toBe(t().noRelayList);

    identity.beginImport();
    identity.setPubkey(PK);
    await sleep(20);
    expect(notes.at(-1)).toBe(t().noRelayList);

    identity.applyRelayList(listEv("ev1", 100, ["wss://listed.example.com"]));
    expect(adds).toEqual([{ url: "wss://listed.example.com", manual: false }]);
  });

  it("counts a revived relay as imported on a manual import", () => {
    const { identity, notes, settings } = harness(["wss://listed.example.com"]);
    settings.relays[0].on = false;
    const ev = listEv("ev1", 100, ["wss://listed.example.com"]);

    identity.beginImport();
    identity.setPubkey(PK);
    identity.applyRelayList(ev);
    expect(settings.relays).toEqual([{ url: "wss://listed.example.com", on: true }]);
    expect(notes.at(-1)).toBe(t().imported);
  });
});
