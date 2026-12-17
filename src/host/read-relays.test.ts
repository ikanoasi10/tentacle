import { describe, expect, it, vi } from "vitest";
import { LOOKUP_RELAYS } from "../constants";
import type { NostrEvent } from "../types";
import { fetchReadRelays } from "./read-relays";

const PK = "a".repeat(64);

const mocks = vi.hoisted(() => ({
  oneShot: [] as { url: string; filter: Record<string, unknown>; auth?: boolean }[],
  relayEvs: new Map<string, unknown[]>(),
  hang: new Set<string>(),
}));

vi.mock("../core/query", () => ({
  oneShotQueryResult: async (
    url: string,
    filter: Record<string, unknown>,
    _timeout: number,
    _max: number,
    signal?: AbortSignal,
    options?: { auth?: boolean },
  ) => {
    mocks.oneShot.push({ url, filter, auth: options?.auth });
    if (mocks.hang.has(url)) {
      await new Promise<void>((resolve) => {
        if (signal?.aborted) resolve();
        else signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      return { events: [], ok: false, failure: "aborted" };
    }
    return { events: mocks.relayEvs.get(url) ?? [], ok: true };
  },
  runLimited: async <T>(
    items: T[],
    _limit: number,
    fn: (item: T) => Promise<void>,
    signal?: AbortSignal,
  ) => {
    await Promise.all(
      items.map(async (item) => {
        if (!signal?.aborted) await fn(item);
      }),
    );
  },
}));

function listEv(id: string, createdAt: number, tags: string[][]): NostrEvent {
  return { id, pubkey: PK, created_at: createdAt, kind: 10002, tags, content: "", sig: "s" };
}

describe("fetchReadRelays", () => {
  it("does nothing without a pubkey", async () => {
    mocks.oneShot.length = 0;
    await expect(fetchReadRelays("", [], true)).resolves.toEqual({ urls: [], event: null });
    expect(mocks.oneShot).toEqual([]);
  });

  it("uses lookup relays and the newest list when the current set is empty", async () => {
    mocks.oneShot.length = 0;
    mocks.hang.clear();
    mocks.relayEvs = new Map([
      [LOOKUP_RELAYS[0], [listEv("old", 100, [["r", "wss://old.example.com"]])]],
      [
        LOOKUP_RELAYS[1],
        [
          listEv("ev1", 200, [
            ["r", "wss://read.example.com/", "read"],
            ["r", "wss://write.example.com", "write"],
            ["r", "ws://127.0.0.1:7777"],
            ["r", "https://bad.example.com"],
          ]),
        ],
      ],
    ]);
    const got = await fetchReadRelays(PK, [], true);
    expect(got.urls).toEqual(["wss://read.example.com", "ws://127.0.0.1:7777"]);
    expect(got.event?.id).toBe("ev1");
    expect(mocks.oneShot.map((q) => q.url)).toEqual(LOOKUP_RELAYS);
    expect(mocks.oneShot.every((q) => q.auth === false)).toBe(true);
  });

  it("does not use lookup relays when lookup is disabled and the set is empty", async () => {
    mocks.oneShot.length = 0;
    await expect(fetchReadRelays(PK, [], false)).resolves.toEqual({ urls: [], event: null });
    expect(mocks.oneShot).toEqual([]);
  });

  it("queries the current relays with auth and returns the first list found", async () => {
    mocks.oneShot.length = 0;
    mocks.hang = new Set(["wss://r0.example.com"]);
    mocks.relayEvs = new Map([
      [
        "wss://r1.example.com",
        [
          listEv("new", 200, [
            ["r", "wss://new.example.com", "read"],
            ["r", "wss://new.example.com/"],
          ]),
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
    expect(mocks.oneShot[0].filter).toEqual({ kinds: [10002], authors: [PK], limit: 1 });
    expect(mocks.oneShot.every((q) => q.auth === true)).toBe(true);
  });

  it("returns empty when no list is found or the fetch is aborted", async () => {
    mocks.hang.clear();
    mocks.relayEvs = new Map();
    await expect(fetchReadRelays(PK, ["wss://r0.example.com"], true)).resolves.toEqual({
      urls: [],
      event: null,
    });
    await expect(fetchReadRelays(PK, [], true)).resolves.toEqual({ urls: [], event: null });
    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchReadRelays(PK, ["wss://r0.example.com"], true, controller.signal),
    ).resolves.toEqual({ urls: [], event: null });
  });
});
