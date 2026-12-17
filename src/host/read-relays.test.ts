import { describe, expect, it, vi } from "vitest";
import type { NostrEvent } from "../types";
import { fetchReadRelays } from "./read-relays";

const PK = "a".repeat(64);

const mocks = vi.hoisted(() => ({
  lookup: [] as string[][],
  oneShot: [] as { url: string; filter: Record<string, unknown> }[],
  lookupEv: null as unknown,
  relayEvs: new Map<string, unknown[]>(),
}));

vi.mock("../core/query", () => ({
  fetchRelayListViaLookup: async (_pk: string, relays?: string[]) => {
    mocks.lookup.push(relays ?? []);
    return mocks.lookupEv;
  },
  oneShotQuery: async (url: string, filter: Record<string, unknown>) => {
    mocks.oneShot.push({ url, filter });
    return mocks.relayEvs.get(url) ?? [];
  },
  runLimited: async <T>(items: T[], _limit: number, fn: (item: T) => Promise<void>) => {
    for (const item of items) await fn(item);
  },
}));

function listEv(id: string, createdAt: number, tags: string[][]): NostrEvent {
  return { id, pubkey: PK, created_at: createdAt, kind: 10002, tags, content: "", sig: "s" };
}

describe("fetchReadRelays", () => {
  it("does nothing without a pubkey", async () => {
    await expect(fetchReadRelays("", [], true)).resolves.toEqual({ urls: [], event: null });
    expect(mocks.lookup).toEqual([]);
    expect(mocks.oneShot).toEqual([]);
  });

  it("uses lookup relays when the current set is empty", async () => {
    mocks.lookup.length = 0;
    mocks.lookupEv = listEv("ev1", 100, [
      ["r", "wss://read.example.com/", "read"],
      ["r", "wss://write.example.com", "write"],
      ["r", "ws://127.0.0.1:7777"],
      ["r", "https://bad.example.com"],
    ]);
    const got = await fetchReadRelays(PK, [], true);
    expect(got.urls).toEqual(["wss://read.example.com", "ws://127.0.0.1:7777"]);
    expect(got.event?.id).toBe("ev1");
    expect(mocks.lookup).toEqual([[]]);
  });

  it("does not use lookup relays when lookup is disabled and the set is empty", async () => {
    mocks.lookup.length = 0;
    await expect(fetchReadRelays(PK, [], false)).resolves.toEqual({ urls: [], event: null });
    expect(mocks.lookup).toEqual([]);
  });

  it("queries the current relays and returns the newest list", async () => {
    mocks.oneShot.length = 0;
    mocks.relayEvs = new Map([
      ["wss://r0.example.com", [listEv("old", 100, [["r", "wss://old.example.com"]])]],
      [
        "wss://r1.example.com",
        [
          listEv("new", 200, [
            ["r", "wss://new.example.com", "read"],
            ["r", "wss://new.example.com/"],
          ]),
          { ...listEv("other", 300, [["r", "wss://other.example.com"]]), pubkey: "b".repeat(64) },
        ],
      ],
    ]);
    const got = await fetchReadRelays(PK, ["wss://r0.example.com", "wss://r1.example.com"], true);
    expect(got.urls).toEqual(["wss://new.example.com"]);
    expect(got.event?.id).toBe("new");
    expect(mocks.oneShot.map((q) => q.url)).toEqual([
      "wss://r0.example.com",
      "wss://r1.example.com",
    ]);
    expect(mocks.oneShot[0].filter).toEqual({ kinds: [10002], authors: [PK] });
  });

  it("returns empty when no list is found", async () => {
    mocks.relayEvs = new Map();
    await expect(fetchReadRelays(PK, ["wss://r0.example.com"], true)).resolves.toEqual({
      urls: [],
      event: null,
    });
    mocks.lookupEv = null;
    await expect(fetchReadRelays(PK, [], true)).resolves.toEqual({ urls: [], event: null });
  });
});
