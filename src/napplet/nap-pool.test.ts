import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NostrEvent } from "../types";
import { UNKNOWN_RELAY } from "../core/pool";
import { NapPool } from "./nap-pool";
import { flush } from "../test-helpers";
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
  it("closes subscriptions on stop and resubscribes on restart", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays([]);
    expect(outbox.subs).toHaveLength(1);
    pool.stop();
    expect(outbox.subs[0]!.closed).toBe(true);
    pool.setRelays([]);
    expect(outbox.subs).toHaveLength(2);
    expect(outbox.subs[1]!.closed).toBe(false);
    const since = outbox.subs[1]!.filters[0]!.since!;
    expect(Math.abs(since - Math.floor(Date.now() / 1000))).toBeLessThan(5);
  });

  it("closes the reaction subscription on stop", async () => {
    vi.useFakeTimers();
    try {
      const outbox = new FakeOutbox();
      const pool = new NapPool(outbox);
      pool.setRelays([]);
      pool.setReactionTargets(["a".repeat(64)]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(outbox.subs).toHaveLength(2);
      const reactionSub = outbox.subs[1]!;
      expect(reactionSub.filters[0]!.kinds).toEqual([7]);
      pool.stop();
      expect(reactionSub.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("forgets wanted profiles on stop so they can be requested again", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays([]);
    pool.wantProfiles(["a".repeat(64)]);
    await flush();
    expect(outbox.queries).toHaveLength(1);
    pool.stop();
    pool.setRelays([]);
    pool.wantProfiles(["a".repeat(64)]);
    await flush();
    expect(outbox.queries).toHaveLength(2);
  });

  it("forgets in-flight wanted profiles on stop so they can be requested again", async () => {
    const outbox = new FakeOutbox();
    const resolvers: ((v: { events: never[] }) => void)[] = [];
    outbox.query = (filters, options) => {
      outbox.queries.push({ filters, options });
      return new Promise((resolve) => {
        resolvers.push(resolve as (v: { events: never[] }) => void);
      });
    };
    const pool = new NapPool(outbox);
    pool.setRelays([]);
    pool.wantProfiles(["a".repeat(64)]);
    expect(outbox.queries).toHaveLength(1);
    pool.stop();
    pool.setRelays([]);
    pool.wantProfiles(["a".repeat(64)]);
    expect(outbox.queries).toHaveLength(2);
    resolvers.forEach((resolve) => resolve({ events: [] }));
    await flush();
  });

  it("does not settle profile wants without an outbox", async () => {
    const pool = new NapPool(undefined);
    let settled = 0;
    pool.onProfileSettled = () => {
      settled++;
    };
    pool.wantProfiles(["a".repeat(64)]);
    await flush();
    expect(settled).toBe(0);
  });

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

describe("NapPool mutation-gap coverage", () => {
  const pk = (n: number) => n.toString(16).padStart(64, "0");

  class DeferredOutbox implements NappletOutbox {
    subs: {
      filters: NappletFilter[];
      options?: { authors?: string[] };
      handler: ((r: NappletRelayResult) => void) | null;
      closed: boolean;
    }[] = [];
    queries: { filters: NappletFilter[]; options?: { authors?: string[] } }[] = [];
    private resolvers: ((r: NappletOutboxResult) => void)[] = [];
    private rejecters: ((e: Error) => void)[] = [];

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

    query(
      filters: NappletFilter[],
      options?: { authors?: string[] },
    ): Promise<NappletOutboxResult> {
      this.queries.push({ filters, options });
      return new Promise((resolve, reject) => {
        this.resolvers.push(resolve);
        this.rejecters.push(reject);
      });
    }

    resolveNext(events: NappletRelayResult[]): void {
      const resolve = this.resolvers.shift();
      this.rejecters.shift();
      if (resolve) resolve({ events });
    }

    rejectNext(): void {
      const reject = this.rejecters.shift();
      this.resolvers.shift();
      if (reject) reject(new Error("boom"));
    }

    push(result: NappletRelayResult): void {
      for (const s of this.subs) if (!s.closed && s.handler) s.handler(result);
    }
  }

  it("subscribes with since as whole seconds", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const before = Math.floor(Date.now() / 1000);
    pool.setRelays([]);
    const after = Math.floor(Date.now() / 1000);
    const since = outbox.subs[0].filters[0].since as number;
    expect(since).toBeGreaterThanOrEqual(before);
    expect(since).toBeLessThanOrEqual(after);
  });

  it("accepts every note before a feed filter is set", () => {
    const pool = new NapPool(new FakeOutbox());
    expect(pool.acceptsNote(pk(1))).toBe(true);
    expect(pool.acceptsNote(pk(2))).toBe(true);
  });

  it("does not resubscribe for the same or an equal feed author list", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays([]);
    const authors = [pk(1), pk(2)];
    pool.setFeedAuthors(authors);
    expect(outbox.subs.length).toBe(2);
    pool.setFeedAuthors(authors);
    pool.setFeedAuthors([pk(1), pk(2)]);
    expect(outbox.subs.length).toBe(2);
  });

  it("resubscribes when the feed authors change in length or content", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays([]);
    pool.setFeedAuthors([pk(1), pk(2)]);
    pool.setFeedAuthors([pk(1)]);
    expect(outbox.subs.length).toBe(3);
    pool.setFeedAuthors([pk(1), pk(3)]);
    expect(outbox.subs.length).toBe(4);
    pool.setFeedAuthors([pk(9), pk(3)]);
    expect(outbox.subs.length).toBe(5);
  });

  it("clears the feed filter when the authors are reset to null", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays([]);
    pool.setFeedAuthors([pk(1)]);
    expect(pool.acceptsNote(pk(2))).toBe(false);
    pool.setFeedAuthors(null);
    expect(pool.acceptsNote(pk(2))).toBe(true);
    expect(outbox.subs[outbox.subs.length - 1].options).toBeUndefined();
  });

  it("applies feed authors set before the relays start", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setFeedAuthors([pk(1)]);
    expect(outbox.subs.length).toBe(0);
    pool.setRelays([]);
    expect(outbox.subs.length).toBe(1);
    expect(outbox.subs[0].options?.authors).toEqual([pk(1)]);
  });

  it("queries a settled profile again when it is wanted again", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = () => [{ event: ev(0, "p1") }];
    const pool = new NapPool(outbox);
    let settled = 0;
    pool.onProfileSettled = () => {
      settled++;
    };
    pool.wantProfiles([pk(1)]);
    await flush();
    expect(outbox.queries.length).toBe(1);
    expect(settled).toBe(1);
    pool.wantProfiles([pk(1)]);
    await flush();
    expect(outbox.queries.length).toBe(2);
    expect(settled).toBe(2);
    pool.wantProfiles([pk(1)], true);
    await flush();
    expect(outbox.queries.length).toBe(3);
    expect(settled).toBe(3);
    pool.clearWants();
    pool.wantProfiles([pk(1)]);
    await flush();
    expect(outbox.queries.length).toBe(4);
    expect(settled).toBe(4);
  });

  it("does not query the same profile twice while a query is in flight", async () => {
    const outbox = new DeferredOutbox();
    const pool = new NapPool(outbox);
    pool.wantProfiles([pk(1)]);
    pool.wantProfiles([pk(1)]);
    expect(outbox.queries).toHaveLength(1);
    outbox.resolveNext([]);
    await flush();
  });

  it("clears the settle timer on stop, clearWants, and early completion", async () => {
    vi.useFakeTimers();
    try {
      const hanging = new DeferredOutbox();
      const stopped = new NapPool(hanging);
      stopped.wantProfiles([pk(1)]);
      expect(vi.getTimerCount()).toBe(1);
      stopped.stop();
      expect(vi.getTimerCount()).toBe(0);
      const cleared = new NapPool(hanging);
      cleared.wantProfiles([pk(2)]);
      expect(vi.getTimerCount()).toBe(1);
      cleared.clearWants();
      expect(vi.getTimerCount()).toBe(0);
      const done = new NapPool(new FakeOutbox());
      done.wantProfiles([pk(3)]);
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores query results that are neither profiles nor relay lists", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = () => [{ event: ev(3, "c1") }];
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onProfile = (e) => seen.push(e.id);
    pool.onRelayList = (e) => seen.push(e.id);
    pool.wantProfiles([pk(1)]);
    await flush();
    expect(seen).toEqual([]);
  });

  it("splits profile wants into chunks of the chunk size", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const keys = Array.from({ length: 1001 }, (_, i) => pk(i + 1));
    pool.wantProfiles(keys);
    await flush();
    expect(outbox.queries.length).toBe(3);
    expect(outbox.queries[0].options?.authors).toEqual(keys.slice(0, 500));
    expect(outbox.queries[1].options?.authors).toEqual(keys.slice(500, 1000));
    expect(outbox.queries[2].options?.authors).toEqual(keys.slice(1000));
    expect(outbox.queries[0].filters[0].authors).toEqual(keys.slice(0, 500));
  });

  it("drops in-flight profile results after clearWants", async () => {
    const outbox = new DeferredOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    let settled = 0;
    pool.onProfile = (e) => seen.push(e.id);
    pool.onProfileSettled = () => {
      settled++;
    };
    pool.wantProfiles([pk(1)]);
    pool.clearWants();
    outbox.resolveNext([{ event: ev(0, "p1") }]);
    await flush();
    expect(seen).toEqual([]);
    expect(settled).toBe(0);
  });

  it("settles each chunk as it is delivered", async () => {
    const outbox = new DeferredOutbox();
    const pool = new NapPool(outbox);
    const log: string[] = [];
    pool.onProfile = (e) => log.push(e.id);
    pool.onProfileSettled = (pks) => log.push(`settled:${pks.length}`);
    const keys = Array.from({ length: 501 }, (_, i) => pk(i + 1));
    pool.wantProfiles(keys);
    await flush();
    expect(outbox.queries.length).toBe(1);
    expect(log).toEqual([]);
    outbox.resolveNext([{ event: ev(0, "p1") }]);
    await flush();
    expect(outbox.queries.length).toBe(2);
    expect(log).toEqual(["p1", "settled:500"]);
    outbox.resolveNext([{ event: ev(0, "p2") }]);
    await flush();
    expect(log).toEqual(["p1", "settled:500", "p2", "settled:1"]);
  });

  it("settles 8 seconds after the profile query and still delivers a late profile", async () => {
    vi.useFakeTimers();
    try {
      const outbox = new DeferredOutbox();
      const pool = new NapPool(outbox);
      const settled: string[][] = [];
      const seen: string[] = [];
      pool.onProfile = (e) => seen.push(e.id);
      pool.onProfileSettled = (pks) => settled.push(pks);
      pool.wantProfiles([pk(1)]);
      await vi.advanceTimersByTimeAsync(7999);
      expect(settled).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toEqual([[pk(1)]]);
      outbox.resolveNext([{ event: ev(0, "late") }]);
      await vi.advanceTimersByTimeAsync(0);
      expect(seen).toEqual(["late"]);
      expect(settled).toEqual([[pk(1)]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("settles when the profile query fails", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = () => {
      throw new Error("boom");
    };
    const pool = new NapPool(outbox);
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.wantProfiles([pk(1)]);
    await flush();
    expect(settled).toEqual([[pk(1)]]);
  });

  it("starts the next chunk at the deadline when a query hangs", async () => {
    vi.useFakeTimers();
    try {
      const outbox = new DeferredOutbox();
      const pool = new NapPool(outbox);
      const settled: string[][] = [];
      pool.onProfileSettled = (pks) => settled.push(pks);
      const keys = Array.from({ length: 501 }, (_, i) => pk(i + 1));
      pool.wantProfiles(keys);
      expect(outbox.queries).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(8000);
      expect(settled.map((pks) => pks.length)).toEqual([500]);
      expect(outbox.queries).toHaveLength(2);
      outbox.resolveNext([]);
      outbox.resolveNext([]);
      await vi.advanceTimersByTimeAsync(0);
      expect(settled.map((pks) => pks.length)).toEqual([500, 1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not start the next chunk when a query fails after clearWants", async () => {
    const outbox = new DeferredOutbox();
    const pool = new NapPool(outbox);
    let settled = 0;
    pool.onProfileSettled = () => {
      settled++;
    };
    const keys = Array.from({ length: 501 }, (_, i) => pk(i + 1));
    pool.wantProfiles(keys);
    pool.clearWants();
    outbox.rejectNext();
    await flush();
    expect(outbox.queries).toHaveLength(1);
    expect(settled).toBe(0);
  });

  it("asks for the latest event with an exact one-shot filter", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.wantContacts(pk(7));
    await flush();
    expect(outbox.queries[0].filters).toEqual([{ kinds: [3], authors: [pk(7)], limit: 1 }]);
    expect(outbox.queries[0].options).toEqual({ authors: [pk(7)] });
  });

  it("stays silent when a one-shot query finds nothing", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onContacts = (e) => seen.push(e.id);
    pool.onRelayList = (e) => seen.push(e.id);
    pool.wantContacts(pk(1));
    pool.wantRelayList(pk(1));
    await flush();
    expect(seen).toEqual([]);
  });

  it("picks the newest one-shot event, smallest id of equals", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = () => [
      { event: ev(3, "old", 100) },
      { event: ev(3, "new", 200) },
      { event: ev(3, "also-new", 200) },
    ];
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onContacts = (e) => seen.push(e.id);
    pool.wantContacts(pk(1));
    await flush();
    expect(seen).toEqual(["also-new"]);
  });

  it("drops an in-flight one-shot result after clearWants", async () => {
    const outbox = new DeferredOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onContacts = (e) => seen.push(e.id);
    pool.wantContacts(pk(1));
    pool.clearWants();
    outbox.resolveNext([{ event: ev(3, "c1") }]);
    await flush();
    expect(seen).toEqual([]);
  });

  it("subscribes only once when the relays are set again", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays(["wss://a.example.com"]);
    pool.setRelays(["wss://b.example.com"]);
    expect(outbox.subs.length).toBe(1);
  });

  it("tolerates a missing outbox", async () => {
    const pool = new NapPool(undefined);
    const seen: string[] = [];
    pool.onProfile = (e) => seen.push(e.id);
    pool.onContacts = (e) => seen.push(e.id);
    pool.onRelayList = (e) => seen.push(e.id);
    expect(() => pool.setRelays(["wss://a.example.com"])).not.toThrow();
    pool.wantProfiles([pk(1)]);
    pool.wantContacts(pk(1));
    pool.wantRelayList(pk(1));
    await flush();
    expect(seen).toEqual([]);
  });

  it("does not deliver non-note events from the subscription", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onEvent = (e) => seen.push(e.id);
    pool.setRelays(["wss://a.example.com"]);
    outbox.push({
      event: ev(0, "p1"),
      sidecar: { relayHints: ["wss://a.example.com"] },
    });
    expect(seen).toEqual([]);
  });

  it("announces a relay once and dedupes repeated hints", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    const statuses: [string, string][] = [];
    pool.onEvent = (_e, r) => seen.push(r);
    pool.onStatus = (url, s) => statuses.push([url, s]);
    pool.setRelays(["wss://a.example.com"]);
    outbox.push({
      event: ev(1, "n1"),
      sidecar: { relayHints: ["wss://a.example.com", "wss://a.example.com"] },
    });
    outbox.push({ event: ev(1, "n2"), sidecar: { relayHints: ["wss://a.example.com"] } });
    expect(seen).toEqual(["wss://a.example.com", "wss://a.example.com"]);
    expect(statuses).toEqual([["wss://a.example.com", "open"]]);
  });

  it("matches relays by their normalized url on both sides", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onEvent = (_e, r) => seen.push(r);
    pool.setRelays(["relay.example.com/"]);
    outbox.push({ event: ev(1, "n1"), sidecar: { relayHints: ["wss://relay.example.com"] } });
    expect(seen).toEqual(["relay.example.com/"]);
    expect(pool.statusOf("relay.example.com/")).toBe("open");

    const outbox2 = new FakeOutbox();
    const pool2 = new NapPool(outbox2);
    const seen2: string[] = [];
    pool2.onEvent = (_e, r) => seen2.push(r);
    pool2.setRelays(["wss://a.example.com"]);
    outbox2.push({ event: ev(1, "n1"), sidecar: { relayHints: ["A.Example.com/"] } });
    expect(seen2).toEqual(["wss://a.example.com"]);
  });
});

describe("NapPool reactions", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("subscribes to kind:7 for the targets, dedupes, and closes on clear", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onReaction = (e) => seen.push(e.id);
    pool.setReactionTargets(["id-b", "id-a", "id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(outbox.subs).toHaveLength(1);
    expect(outbox.subs[0].filters[0].kinds).toEqual([7]);
    expect(outbox.subs[0].filters[0]["#e"]).toEqual(["id-a", "id-b"]);
    outbox.push({ event: ev(7, "r1") });
    outbox.push({ event: ev(1, "n1") });
    expect(seen).toEqual(["r1"]);
    pool.setReactionTargets(["id-a", "id-b"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(outbox.subs).toHaveLength(1);
    pool.clearWants();
    await vi.advanceTimersByTimeAsync(400);
    expect(outbox.subs[0].closed).toBe(true);
    expect(outbox.subs).toHaveLength(1);
  });
});

describe("NapPool reaction edges", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("resubscribes when targets change to different ids of the same length", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setReactionTargets(["id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    pool.setReactionTargets(["id-b"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(outbox.subs).toHaveLength(2);
    expect(outbox.subs[0].closed).toBe(true);
    expect(outbox.subs[1].filters[0]["#e"]).toEqual(["id-b"]);
    const since = outbox.subs[1].filters[0].since as number;
    expect(Math.abs(since - Math.floor(Date.now() / 1000))).toBeLessThanOrEqual(2);
  });

  it("only subscribes once for rapid target changes", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setReactionTargets(["id-a"]);
    pool.setReactionTargets(["id-b"]);
    pool.setReactionTargets(["id-c"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(outbox.subs).toHaveLength(1);
    expect(outbox.subs[0].filters[0]["#e"]).toEqual(["id-c"]);
  });
});

describe("NapPool reaction partial overlap", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("resubscribes when only some target ids stay the same", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setReactionTargets(["id-a", "id-b"]);
    await vi.advanceTimersByTimeAsync(400);
    pool.setReactionTargets(["id-a", "id-c"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(outbox.subs).toHaveLength(2);
    expect(outbox.subs[1].filters[0]["#e"]).toEqual(["id-a", "id-c"]);
  });
});

describe("NapPool stop reaction state", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not revive reaction targets cleared by stop when the plan toggles", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays([]);
    pool.setReactionTargets(["a".repeat(64)]);
    await vi.advanceTimersByTimeAsync(400);
    expect(outbox.subs).toHaveLength(2);
    pool.setLivePlan("public", true);
    pool.stop();
    pool.setLivePlan("public", false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(outbox.subs).toHaveLength(2);
  });
});

describe("NapPool stop edges", () => {
  it("stop without outbox and double stop do not throw", () => {
    const pool = new NapPool(undefined);
    expect(() => pool.stop()).not.toThrow();
    expect(() => pool.stop()).not.toThrow();
  });
  it("setFeedAuthors(null) again does not resubscribe", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays(["wss://a.example.com"]);
    const before = outbox.subs.length;
    pool.setFeedAuthors(null);
    expect(outbox.subs.length).toBe(before);
  });
});

describe("NapPool generation", () => {
  it("does not deliver profile results requested before stop and clearWants", async () => {
    const outbox = new FakeOutbox();
    let resolveQuery: (v: { events: never[] }) => void = () => {};
    outbox.query = () =>
      new Promise((resolve) => {
        resolveQuery = resolve as typeof resolveQuery;
      });
    const pool = new NapPool(outbox);
    const profiles: string[] = [];
    pool.onProfile = (e) => profiles.push(e.id);
    pool.setRelays([]);
    pool.wantProfiles(["a".repeat(64)]);
    pool.stop();
    pool.clearWants();
    resolveQuery({ events: [{ event: ev(0, "stale") }] as never[] });
    await flush();
    expect(profiles).toEqual([]);
  });
});

describe("NapPool live plan", () => {
  it("does not narrow the main subscription for a buzz plan", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.setRelays([]);
    pool.setLivePlan("buzz", false);
    pool.setFeedAuthors(["b".repeat(64)]);
    const sub = outbox.subs[outbox.subs.length - 1];
    expect(sub.filters[0]).toMatchObject({ kinds: [1, 5], authors: ["b".repeat(64)] });
    expect(pool.acceptsNote("b".repeat(64))).toBe(true);
    expect(pool.acceptsNote("c".repeat(64))).toBe(false);
    pool.setFeedAuthors(null);
    const global = outbox.subs[outbox.subs.length - 1];
    expect(global.filters[0]).toMatchObject({ kinds: [1, 5] });
    expect(global.filters[0]).not.toHaveProperty("authors");
    expect(pool.acceptsNote("c".repeat(64))).toBe(true);
  });

  it("does not subscribe to reactions when no targets were ever set", async () => {
    vi.useFakeTimers();
    try {
      const outbox = new FakeOutbox();
      const pool = new NapPool(outbox);
      pool.setRelays([]);
      pool.setLivePlan("public", true);
      await vi.advanceTimersByTimeAsync(400);
      pool.setLivePlan("public", false);
      await vi.advanceTimersByTimeAsync(400);
      expect(outbox.subs).toHaveLength(1);
      expect(outbox.subs[0].filters[0].kinds).toEqual([1, 5]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gates the reaction subscription by data saver", async () => {
    vi.useFakeTimers();
    try {
      const outbox = new FakeOutbox();
      const pool = new NapPool(outbox);
      pool.setRelays([]);
      pool.setReactionTargets(["a".repeat(64)]);
      await vi.advanceTimersByTimeAsync(400);
      expect(outbox.subs).toHaveLength(2);
      const react = outbox.subs[1];
      expect(react.filters[0].kinds).toEqual([7]);
      pool.setLivePlan("public", true);
      await vi.advanceTimersByTimeAsync(400);
      expect(react.closed).toBe(true);
      expect(outbox.subs).toHaveLength(2);
      pool.setLivePlan("buzz", true);
      await vi.advanceTimersByTimeAsync(400);
      expect(outbox.subs).toHaveLength(2);
      pool.setLivePlan("buzz", false);
      await vi.advanceTimersByTimeAsync(400);
      expect(outbox.subs).toHaveLength(3);
      expect(outbox.subs[2].filters[0].kinds).toEqual([7]);
      expect(outbox.subs[2].closed).toBe(false);
      pool.setLivePlan("buzz", false);
      await vi.advanceTimersByTimeAsync(400);
      expect(outbox.subs).toHaveLength(3);
      pool.setLivePlan("follow", false);
      await vi.advanceTimersByTimeAsync(400);
      expect(outbox.subs).toHaveLength(3);
      expect(outbox.subs[2].closed).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("NapPool expiration on arrival", () => {
  const withExpiration = (event: NostrEvent, expiration: string): NostrEvent => ({
    ...event,
    tags: [...event.tags, ["expiration", expiration]],
  });
  const now = Math.floor(Date.now() / 1000);
  const expired = (kind: number, id: string, createdAt = 100) =>
    withExpiration(ev(kind, id, createdAt), String(now - 60));
  const live = (kind: number, id: string, createdAt = 100) =>
    withExpiration(ev(kind, id, createdAt), String(now + 3600));

  it("drops expired notes and deletions from the main subscription", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    const statuses: string[] = [];
    pool.onEvent = (e, relay) => seen.push(`${e.id}:${relay}`);
    pool.onDelete = (id) => seen.push(`delete:${id}`);
    pool.onStatus = (url) => statuses.push(url);
    pool.setRelays(["wss://a.example.com"]);
    const deletion = expired(5, "del-expired");
    deletion.tags = [
      ["e", "target"],
      ["expiration", String(now - 60)],
    ];
    outbox.push({
      event: expired(1, "note-expired"),
      sidecar: { relayHints: ["wss://a.example.com"] },
    });
    outbox.push({ event: deletion });
    expect(seen).toEqual([]);
    expect(statuses).toEqual([]);
    outbox.push({
      event: live(1, "note-live"),
      sidecar: { relayHints: ["wss://a.example.com"] },
    });
    expect(seen).toEqual(["note-live:wss://a.example.com"]);
    expect(statuses).toEqual(["wss://a.example.com"]);
  });

  it("drops expired profiles and relay lists from profile wants", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = () => [
      { event: expired(0, "profile-expired") },
      { event: expired(10002, "list-expired") },
      { event: live(0, "profile-live") },
      { event: live(10002, "list-live") },
    ];
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onProfile = (e) => seen.push(`profile:${e.id}`);
    pool.onRelayList = (e) => seen.push(`list:${e.id}`);
    pool.wantProfiles(["a".repeat(64)]);
    await flush();
    expect(seen).toEqual(["profile:profile-live", "list:list-live"]);
  });

  it("does not let an expired newer contacts or relay list win", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = (filters) => {
      const kind = (filters[0].kinds as number[])[0];
      return [
        { event: expired(kind, `expired-${kind}`, 200) },
        { event: live(kind, `live-${kind}`, 100) },
      ];
    };
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onContacts = (e) => seen.push(e.id);
    pool.onRelayList = (e) => seen.push(e.id);
    pool.wantContacts("a".repeat(64));
    pool.wantRelayList("a".repeat(64));
    await flush();
    expect(seen.sort()).toEqual(["live-10002", "live-3"]);
  });

  it("drops a hintless expired note instead of attributing it to the unknown relay", () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onEvent = (e, relay) => seen.push(`${e.id}:${relay}`);
    pool.setRelays([]);
    outbox.push({ event: expired(1, "note-expired-hintless") });
    expect(seen).toEqual([]);
    outbox.push({ event: live(1, "note-live-hintless") });
    expect(seen).toEqual([`note-live-hintless:${UNKNOWN_RELAY}`]);
  });

  it("settles profile wants when only expired profiles and lists arrive", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = () => [
      { event: expired(0, "profile-expired-only") },
      { event: expired(10002, "list-expired-only") },
    ];
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    let settled = false;
    pool.onProfile = (e) => seen.push(e.id);
    pool.onRelayList = (e) => seen.push(e.id);
    pool.onProfileSettled = () => {
      settled = true;
    };
    pool.wantProfiles(["a".repeat(64)]);
    await flush();
    expect(seen).toEqual([]);
    expect(settled).toBe(true);
  });

  it("keeps a live contacts or relay list when an expired newer one arrives after it", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = (filters) => {
      const kind = (filters[0].kinds as number[])[0];
      return [
        { event: live(kind, `live-first-${kind}`, 100) },
        { event: expired(kind, `expired-later-${kind}`, 200) },
      ];
    };
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onContacts = (e) => seen.push(e.id);
    pool.onRelayList = (e) => seen.push(e.id);
    pool.wantContacts("a".repeat(64));
    pool.wantRelayList("a".repeat(64));
    await flush();
    expect(seen.sort()).toEqual(["live-first-10002", "live-first-3"]);
  });

  it("delivers nothing when only expired contacts and relay lists arrive", async () => {
    const outbox = new FakeOutbox();
    outbox.queryImpl = (filters) => {
      const kind = (filters[0].kinds as number[])[0];
      return [{ event: expired(kind, `expired-only-${kind}`, 200) }];
    };
    const pool = new NapPool(outbox);
    const seen: string[] = [];
    pool.onContacts = (e) => seen.push(e.id);
    pool.onRelayList = (e) => seen.push(e.id);
    pool.wantContacts("a".repeat(64));
    pool.wantRelayList("a".repeat(64));
    await flush();
    expect(seen).toEqual([]);
  });

  it("drops expired reactions from the reaction subscription", async () => {
    vi.useFakeTimers();
    try {
      const outbox = new FakeOutbox();
      const pool = new NapPool(outbox);
      const seen: string[] = [];
      pool.onReaction = (e) => seen.push(e.id);
      pool.setRelays([]);
      pool.setReactionTargets(["a".repeat(64)]);
      await vi.advanceTimersByTimeAsync(400);
      outbox.push({ event: expired(7, "reaction-expired") });
      expect(seen).toEqual([]);
      outbox.push({ event: live(7, "reaction-live") });
      expect(seen).toEqual(["reaction-live"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("NapPool profile wants", () => {
  it("re-queries a wanted profile only when forced", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.wantProfiles(["a".repeat(64)]);
    pool.wantProfiles(["a".repeat(64)]);
    expect(outbox.queries).toHaveLength(1);
    pool.wantProfiles(["a".repeat(64)], true);
    expect(outbox.queries).toHaveLength(2);
    await flush();
  });

  it("forgets wanted profiles on clearWants so they can be requested again", async () => {
    const outbox = new FakeOutbox();
    const pool = new NapPool(outbox);
    pool.wantProfiles(["a".repeat(64)]);
    pool.clearWants();
    pool.wantProfiles(["a".repeat(64)]);
    expect(outbox.queries).toHaveLength(2);
    await flush();
  });
});
