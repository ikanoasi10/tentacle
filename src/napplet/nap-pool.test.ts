import { describe, expect, it } from "vitest";
import type { NostrEvent } from "../types";
import { UNKNOWN_RELAY } from "../core/pool";
import { NapPool } from "./nap-pool";
import type {
  NappletFilter,
  NappletOutbox,
  NappletOutboxResult,
  NappletRelayResult,
} from "./types";

function ev(kind: number, id: string, created_at = 100): NostrEvent {
  return {
    id,
    pubkey: "a".repeat(64),
    kind,
    content: "",
    tags: [],
    created_at,
    sig: "s",
  } as NostrEvent;
}

class FakeOutbox implements NappletOutbox {
  subs: {
    filters: NappletFilter[];
    options?: { authors?: string[] };
    handler: ((r: NappletRelayResult) => void) | null;
    closed: boolean;
  }[] = [];
  queries: { filters: NappletFilter[]; options?: { authors?: string[] } }[] = [];
  queryImpl: (filters: NappletFilter[]) => NappletRelayResult[] = () => [];

  subscribe(
    filters: NappletFilter[],
    options?: { authors?: string[] },
  ): {
    on(event: "event", cb: (r: NappletRelayResult) => void): void;
    on(event: "closed", cb: (reason?: string) => void): void;
    close(): void;
  } {
    const rec: (typeof this.subs)[number] = { filters, options, handler: null, closed: false };
    this.subs.push(rec);
    return {
      on: (event: string, cb: (r: NappletRelayResult) => void) => {
        if (event === "event") rec.handler = cb;
      },
      close: () => {
        rec.closed = true;
      },
    };
  }

  query(filters: NappletFilter[], options?: { authors?: string[] }): Promise<NappletOutboxResult> {
    this.queries.push({ filters, options });
    return Promise.resolve({ events: this.queryImpl(filters) });
  }

  push(result: NappletRelayResult): void {
    for (const s of this.subs) if (!s.closed && s.handler) s.handler(result);
  }
}

describe("NapPool", () => {
  it("fans an event out to every relay in its hints and reports new relays", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const seen: [string, string][] = [];
    const statuses: string[] = [];
    pool.onEvent = (e, r) => seen.push([e.id, r]);
    pool.onStatus = (url) => statuses.push(url);
    pool.setRelays(["wss://a.example.com", "wss://b.example.com"]);
    outbox.push({
      event: ev(1, "n1"),
      sidecar: { relayHints: ["wss://a.example.com", "wss://b.example.com"] },
    });
    expect(seen).toEqual([
      ["n1", "wss://a.example.com"],
      ["n1", "wss://b.example.com"],
    ]);
    expect(statuses).toContain("wss://a.example.com");
    expect(statuses).toContain("wss://b.example.com");
    expect(pool.statusOf("wss://a.example.com")).toBe("open");
  });

  it("attributes hintless events to the unknown relay without announcing a node", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    const statuses: string[] = [];
    pool.onEvent = (_e, r) => seen.push(r);
    pool.onStatus = (url) => statuses.push(url);
    pool.setRelays([]);
    outbox.push({ event: ev(1, "n1") });
    expect(seen).toEqual([UNKNOWN_RELAY]);
    expect(statuses).not.toContain(UNKNOWN_RELAY);
    expect(pool.statusOf(UNKNOWN_RELAY)).toBe("open");
  });

  it("resubscribes with the author filter when the feed changes", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays([]);
    pool.setFeedAuthors(["b".repeat(64)]);
    expect(outbox.subs.length).toBe(2);
    expect(outbox.subs[0].closed).toBe(true);
    expect(outbox.subs[1].filters[0]).toMatchObject({ kinds: [1, 5], authors: ["b".repeat(64)] });
    expect(pool.acceptsNote("b".repeat(64))).toBe(true);
    expect(pool.acceptsNote("c".repeat(64))).toBe(false);
  });

  it("keeps nodes and lines within the own relay set", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    const statuses: string[] = [];
    pool.onEvent = (_e, r) => seen.push(r);
    pool.onStatus = (url) => statuses.push(url);
    pool.setRelays(["wss://a.example.com"]);
    outbox.push({
      event: ev(1, "n1"),
      sidecar: { relayHints: ["wss://a.example.com", "wss://x.example.com"] },
    });
    expect(seen).toEqual(["wss://a.example.com"]);
    expect(statuses).toEqual(["wss://a.example.com"]);
    outbox.push({ event: ev(1, "n2"), sidecar: { relayHints: ["wss://x.example.com"] } });
    expect(seen).toEqual(["wss://a.example.com", UNKNOWN_RELAY]);
    expect(statuses).toEqual(["wss://a.example.com"]);
    expect(pool.statusOf("wss://x.example.com")).toBe("closed");
  });

  it("passes the feed authors as subscribe options", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays([]);
    expect(outbox.subs[0].options).toBeUndefined();
    pool.setFeedAuthors(["b".repeat(64)]);
    expect(outbox.subs[1].options?.authors).toEqual(["b".repeat(64)]);
  });

  it("answers profile wants through query and settles", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = () => [{ event: ev(0, "p1") }];
    const pool = new NapPool(outbox);
    const profiles: string[] = [];
    let settled = false;
    pool.onProfile = (e) => profiles.push(e.id);
    pool.onProfileSettled = () => {
      settled = true;
    };
    pool.wantProfiles(["a".repeat(64)]);
    await new Promise((r) => setTimeout(r, 0));
    expect(profiles).toEqual(["p1"]);
    expect(settled).toBe(true);
    expect(outbox.queries[0].options?.authors).toEqual(["a".repeat(64)]);
  });

  it("delivers the latest contacts and relay list events", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = (filters) => {
      const kind = (filters[0].kinds as number[])[0];
      return [{ event: ev(kind, `k${kind}`, 5) }, { event: ev(kind, `old${kind}`, 1) }];
    };
    const pool = new NapPool(outbox);
    const got: string[] = [];
    pool.onContacts = (e) => got.push(e.id);
    pool.onRelayList = (e) => got.push(e.id);
    pool.wantContacts("a".repeat(64));
    pool.wantRelayList("a".repeat(64));
    await new Promise((r) => setTimeout(r, 0));
    expect(got.sort()).toEqual(["k10002", "k3"]);
  });

  it("routes relay lists from profile wants to onRelayList", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = () => [{ event: ev(0, "p1") }, { event: ev(10002, "r1") }];
    const pool = new NapPool(outbox);
    const profiles: string[] = [];
    const lists: string[] = [];
    pool.onProfile = (e) => profiles.push(e.id);
    pool.onRelayList = (e) => lists.push(e.id);
    pool.wantProfiles(["a".repeat(64)]);
    await new Promise((r) => setTimeout(r, 0));
    expect(profiles).toEqual(["p1"]);
    expect(lists).toEqual(["r1"]);
    expect(outbox.queries[0].filters[0].kinds).toEqual([0, 10002]);
  });
});

describe("NapPool deletions", () => {
  it("routes kind:5 e-tags to onDelete with the deleter pubkey", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const deleted: [string, string][] = [];
    pool.onDelete = (id, pk) => deleted.push([id, pk]);
    pool.setRelays(["wss://r.example.com"]);
    const del = ev(5, "del-1");
    del.tags = [
      ["e", "target-1"],
      ["e", "target-2"],
      ["a", "30023:xyz"],
    ];
    outbox.push({ event: del });
    expect(deleted).toEqual([
      ["target-1", "a".repeat(64)],
      ["target-2", "a".repeat(64)],
    ]);
  });
});
