import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HOLD_MAX_MS,
  LINES_MS,
  MAX_CARDS,
  QUEUE_MAX,
  RELEASED_CAP,
  TOMBSTONE_CAP,
} from "../constants";
import { Aggregator, staleLimitMs } from "./aggregator";
import { holdMsForLength, readableLength } from "./text";

import { type ShowItem } from "../types";

(globalThis as unknown as { window: unknown }).window = globalThis;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function noteEv(id: string): NostrEvent {
  return {
    id,
    pubkey: `pk-${id}`,
    created_at: Math.floor(Date.now() / 1000),
    kind: 1,
    tags: [],
    content: "hi",
    sig: "s",
  };
}

describe("Aggregator", () => {
  it("adds relays from copies that arrive while the item waits in the queue", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    agg.push(noteEv("a"), "wss://r2.example.com");
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems).toHaveLength(1);
    expect(shownItems[0].deliveredBy).toEqual(["wss://r1.example.com", "wss://r2.example.com"]);
  });

  it("routes copies to onExtraCopy once the item is on display", async () => {
    const agg = new Aggregator(10);
    const extra: [string, string][] = [];
    agg.onExtraCopy = (id, relay) => extra.push([id, relay]);
    agg.push(noteEv("b"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    agg.push(noteEv("b"), "wss://r2.example.com");
    expect(extra).toEqual([["b", "wss://r2.example.com"]]);
  });

  it("does not resurrect items dropped from a full queue", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    for (let i = 0; i < 31; i++) agg.push(noteEv(`e${i}`), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    agg.push(noteEv("e0"), "wss://r2.example.com");
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems.map((i) => i.event.id)).not.toContain("e0");
    expect(shownItems).toHaveLength(30);
  });

  it("routes copies of queue-dropped items to onExtraCopy", async () => {
    const agg = new Aggregator(10);
    agg.canShow = () => false;
    const extra: string[] = [];
    agg.onExtraCopy = (id) => extra.push(id);
    for (let i = 0; i < QUEUE_MAX + 1; i++) agg.push(noteEv(`q${i}`), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    agg.push(noteEv("q0"), "wss://r2.example.com");
    expect(extra).toEqual(["q0"]);
  });

  it("drops aggregating items on dropBacklog", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.push(noteEv("c"), "wss://r1.example.com");
    agg.dropBacklog();
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems).toHaveLength(0);
    agg.push(noteEv("c"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems).toHaveLength(1);
  });

  it("drops queued items on dropBacklog", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("d"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    agg.dropBacklog();
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems).toHaveLength(0);
  });

  it("keeps displayed items shown across dropBacklog", async () => {
    const agg = new Aggregator(10);
    const extra: [string, string][] = [];
    agg.onExtraCopy = (id, relay) => extra.push([id, relay]);
    agg.push(noteEv("e"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    agg.dropBacklog();
    agg.push(noteEv("e"), "wss://r2.example.com");
    expect(extra).toEqual([["e", "wss://r2.example.com"]]);
  });
});

describe("Aggregator removeRelay", () => {
  const A = "wss://r1.example.com";
  const B = "wss://r2.example.com";

  it("drops a pending post whose only relay is removed", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.push(noteEv("a"), A);
    agg.removeRelay(A);
    await vi.advanceTimersByTimeAsync(70);
    expect(shown).toEqual([]);
  });

  it("keeps a pending post with the removed relay struck from its list", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.push(noteEv("a"), A);
    agg.push(noteEv("a"), B);
    agg.removeRelay(A);
    await vi.advanceTimersByTimeAsync(70);
    expect(shown.map((i) => i.deliveredBy)).toEqual([[B]]);
  });

  it("drops a queued post whose only relay is removed", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), A);
    await vi.advanceTimersByTimeAsync(70);
    agg.removeRelay(A);
    agg.canShow = () => true;
    agg.drain();
    expect(shown).toEqual([]);
  });

  it("routes copies to onExtraCopy after removeRelay drops a queued item", async () => {
    const agg = new Aggregator(10);
    agg.canShow = () => false;
    const extra: string[] = [];
    agg.onExtraCopy = (id) => extra.push(id);
    agg.push(noteEv("a"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    agg.removeRelay("wss://r1.example.com");
    agg.push(noteEv("a"), "wss://r2.example.com");
    expect(extra).toEqual(["a"]);
  });

  it("keeps a queued post with the removed relay struck from its list", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), A);
    agg.push(noteEv("a"), B);
    await vi.advanceTimersByTimeAsync(70);
    agg.removeRelay(A);
    agg.canShow = () => true;
    agg.drain();
    expect(shown.map((i) => i.deliveredBy)).toEqual([[B]]);
  });
});

describe("Aggregator stale drop", () => {
  const itemOf = (ev: NostrEvent): ShowItem => ({
    event: ev,
    deliveredBy: ["wss://r1.example.com"],
  });

  it("derives the stale limit from the display constants", () => {
    const ev = noteEv("limit");
    const expected =
      10 +
      LINES_MS +
      holdMsForLength(readableLength(ev.content, ev.tags, () => null)) +
      Math.ceil(QUEUE_MAX / MAX_CARDS) * (LINES_MS + HOLD_MAX_MS);
    expect(staleLimitMs(itemOf(ev), 10)).toBe(expected);
  });

  it("drops items older than the stale limit instead of showing them", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    const stale = noteEv("stale");
    stale.created_at =
      Math.floor(Date.now() / 1000) - Math.ceil(staleLimitMs(itemOf(stale), 10) / 1000) - 60;
    agg.push(stale, "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    agg.drain();
    expect(shownItems).toHaveLength(0);
  });

  it("shows items younger than the stale limit", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    const fresh = noteEv("fresh");
    fresh.created_at = Math.floor(Date.now() / 1000) - 5;
    agg.push(fresh, "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems.map((i) => i.event.id)).toEqual(["fresh"]);
  });
});

describe("Aggregator deterministic cleanup", () => {
  it("does not let a removed pending timer release a re-pushed post early", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(100);
      const shown: ShowItem[] = [];
      agg.onShow = (item) => shown.push(item);
      agg.push(noteEv("x"), "wss://r1.example.com");
      vi.advanceTimersByTime(40);
      agg.removeRelay("wss://r1.example.com");
      agg.push(noteEv("x"), "wss://r2.example.com");
      vi.advanceTimersByTime(60);
      expect(shown).toEqual([]);
      vi.advanceTimersByTime(40);
      expect(shown.map((i) => i.deliveredBy)).toEqual([["wss://r2.example.com"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never shows a pending post whose only relay was removed", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(100);
      const shown: ShowItem[] = [];
      agg.onShow = (item) => shown.push(item);
      agg.push(noteEv("y"), "wss://r1.example.com");
      agg.removeRelay("wss://r1.example.com");
      vi.advanceTimersByTime(300);
      expect(shown).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("routes copies to onExtraCopy once the item has drained", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(100);
      const extra: [string, string][] = [];
      agg.onExtraCopy = (id, relay) => extra.push([id, relay]);
      agg.push(noteEv("z"), "wss://r1.example.com");
      vi.advanceTimersByTime(100);
      agg.push(noteEv("z"), "wss://r2.example.com");
      expect(extra).toEqual([["z", "wss://r2.example.com"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not let a dropped backlog timer release a re-pushed post early", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(100);
      const shown: ShowItem[] = [];
      agg.onShow = (item) => shown.push(item);
      agg.push(noteEv("b"), "wss://r1.example.com");
      vi.advanceTimersByTime(40);
      agg.dropBacklog();
      agg.push(noteEv("b"), "wss://r2.example.com");
      vi.advanceTimersByTime(60);
      expect(shown).toEqual([]);
      vi.advanceTimersByTime(40);
      expect(shown.map((i) => i.deliveredBy)).toEqual([["wss://r2.example.com"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("routes copies to onExtraCopy after dropBacklog clears the queue", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(100);
      const extra: [string, string][] = [];
      agg.onExtraCopy = (id, relay) => extra.push([id, relay]);
      agg.canShow = () => false;
      agg.push(noteEv("w"), "wss://r1.example.com");
      vi.advanceTimersByTime(100);
      agg.dropBacklog();
      agg.push(noteEv("w"), "wss://r2.example.com");
      expect(extra).toEqual([["w", "wss://r2.example.com"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not duplicate a relay when the same copy arrives while queued", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(100);
      const shown: ShowItem[] = [];
      agg.onShow = (item) => shown.push(item);
      agg.canShow = () => false;
      agg.push(noteEv("q"), "wss://r1.example.com");
      vi.advanceTimersByTime(100);
      agg.push(noteEv("q"), "wss://r1.example.com");
      agg.push(noteEv("q"), "wss://r2.example.com");
      agg.canShow = () => true;
      agg.drain();
      expect(shown.map((i) => i.deliveredBy)).toEqual([
        ["wss://r1.example.com", "wss://r2.example.com"],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the newest released ids as released after the released cap eviction", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(10);
      const shownIds: string[] = [];
      const extra: string[] = [];
      agg.onShow = (item) => shownIds.push(item.event.id);
      agg.onExtraCopy = (id) => extra.push(id);
      for (let i = 0; i <= RELEASED_CAP; i++) agg.push(noteEv(`s${i}`), "wss://r1.example.com");
      vi.advanceTimersByTime(20);
      agg.push(noteEv(`s${RELEASED_CAP}`), "wss://r2.example.com");
      expect(extra).toEqual([`s${RELEASED_CAP}`]);
      expect(shownIds.filter((id) => id === `s${RELEASED_CAP}`)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("evicts the oldest released ids only past the released cap", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(10);
      const shownIds: string[] = [];
      const extra: string[] = [];
      agg.onShow = (item) => shownIds.push(item.event.id);
      agg.onExtraCopy = (id) => extra.push(id);
      for (let i = 0; i < RELEASED_CAP; i++) agg.push(noteEv(`s${i}`), "wss://r1.example.com");
      vi.advanceTimersByTime(20);
      agg.push(noteEv("s0"), "wss://r2.example.com");
      expect(extra).toEqual(["s0"]);
      agg.push(noteEv(`s${RELEASED_CAP}`), "wss://r1.example.com");
      vi.advanceTimersByTime(20);
      agg.push(noteEv("s0"), "wss://r2.example.com");
      vi.advanceTimersByTime(20);
      expect(shownIds.filter((id) => id === "s0")).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Aggregator stale boundary", () => {
  it("shows an item whose age equals the stale limit exactly", () => {
    vi.useFakeTimers();
    try {
      const start = 1_700_000_000_580;
      vi.setSystemTime(start);
      const agg = new Aggregator(10);
      const shown: ShowItem[] = [];
      agg.onShow = (item) => shown.push(item);
      const ev = noteEv("edge");
      const limit = staleLimitMs({ event: ev, deliveredBy: [] }, 10);
      ev.created_at = (start + 10 - limit) / 1000;
      agg.push(ev, "wss://r1.example.com");
      vi.advanceTimersByTime(10);
      expect(shown.map((i) => i.event.id)).toEqual(["edge"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops an item one millisecond past the stale limit", () => {
    vi.useFakeTimers();
    try {
      const start = 1_700_000_000_580;
      vi.setSystemTime(start);
      const agg = new Aggregator(10);
      const shown: ShowItem[] = [];
      agg.onShow = (item) => shown.push(item);
      agg.canShow = () => false;
      const ev = noteEv("past");
      const limit = staleLimitMs({ event: ev, deliveredBy: [] }, 10);
      ev.created_at = (start + 10 - limit) / 1000;
      agg.push(ev, "wss://r1.example.com");
      vi.advanceTimersByTime(11);
      agg.canShow = () => true;
      agg.drain();
      expect(shown).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Aggregator deletions", () => {
  it("drops a pending item when its author retracts it", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.push(noteEv("a"), "wss://r1.example.com");
    expect(agg.retract("a", "pk-a")).toBe(false);
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems).toHaveLength(0);
  });

  it("ignores a retraction from someone other than the author", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.push(noteEv("a"), "wss://r1.example.com");
    expect(agg.retract("a", "pk-other")).toBe(false);
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems).toHaveLength(1);
  });

  it("drops a queued item when its author retracts it", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(agg.retract("a", "pk-a")).toBe(false);
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems).toHaveLength(0);
  });

  it("suppresses an event whose deletion arrived first, for the author only", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    expect(agg.retract("a", "pk-a")).toBe(false);
    agg.push(noteEv("a"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems).toHaveLength(0);
    expect(agg.retract("b", "pk-other")).toBe(false);
    agg.push(noteEv("b"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems.map((i) => i.event.id)).toEqual(["b"]);
  });

  it("reports a displayed item and suppresses its later copies", async () => {
    const agg = new Aggregator(10);
    const extra: [string, string][] = [];
    agg.onShow = () => {};
    agg.onExtraCopy = (id, relay) => extra.push([id, relay]);
    agg.push(noteEv("a"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(agg.retract("a", "pk-a")).toBe(true);
    agg.push(noteEv("a"), "wss://r2.example.com");
    expect(extra).toEqual([]);
  });
});

describe("Aggregator deletion guards", () => {
  it("keeps other queued items when one is retracted", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), "wss://r1.example.com");
    agg.push(noteEv("b"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(agg.retract("a", "pk-a")).toBe(false);
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems.map((i) => i.event.id)).toEqual(["b"]);
  });

  it("does not retract a queued item for a non-author and says so", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(agg.retract("a", "pk-other")).toBe(false);
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems.map((i) => i.event.id)).toEqual(["a"]);
  });

  it("caps the tombstone backlog and evicts the oldest first", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    for (let i = 0; i < TOMBSTONE_CAP; i++) agg.retract(`t${i}`, `pk-t${i}`);
    agg.retract(`t${TOMBSTONE_CAP}`, `pk-t${TOMBSTONE_CAP}`);
    agg.push(noteEv("t1"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems).toHaveLength(0);
    agg.push(noteEv("t0"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems.map((item) => item.event.id)).toEqual(["t0"]);
  });

  it("keeps suppressing a retracted pending item when a copy arrives later", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.push(noteEv("a"), "wss://r1.example.com");
    expect(agg.retract("a", "pk-a")).toBe(false);
    agg.push(noteEv("a"), "wss://r2.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems).toHaveLength(0);
  });
});

describe("Aggregator mutation-gap coverage", () => {
  it("collects relays from copies that arrive during the aggregation window", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(100);
      const shown: ShowItem[] = [];
      agg.onShow = (item) => shown.push(item);
      agg.push(noteEv("win"), "wss://r1.example.com");
      agg.push(noteEv("win"), "wss://r2.example.com");
      vi.advanceTimersByTime(100);
      expect(shown.map((i) => i.deliveredBy)).toEqual([
        ["wss://r1.example.com", "wss://r2.example.com"],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not resurrect a queued item retracted by its author", async () => {
    const agg = new Aggregator(5);
    agg.canShow = () => false;
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.push(noteEv("q"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(30);
    expect(agg.retract("q", "pk-q")).toBe(false);
    agg.push(noteEv("q"), "wss://r2.example.com");
    agg.canShow = () => true;
    agg.drain();
    await vi.advanceTimersByTimeAsync(30);
    expect(shown).toEqual([]);
  });

  it("does not resurrect a retracted queued item after its shown record is evicted", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(100);
      const shown: ShowItem[] = [];
      agg.onShow = (item) => shown.push(item);
      agg.canShow = () => false;
      agg.push(noteEv("q"), "wss://r1.example.com");
      vi.advanceTimersByTime(100);
      expect(agg.retract("q", "pk-q")).toBe(false);
      for (let i = 0; i < RELEASED_CAP; i++) agg.push(noteEv(`f${i}`), "wss://r1.example.com");
      vi.advanceTimersByTime(100);
      agg.canShow = () => true;
      agg.push(noteEv("q"), "wss://r2.example.com");
      vi.advanceTimersByTime(100);
      for (let i = 0; i <= QUEUE_MAX; i++) agg.drain();
      expect(shown.map((item) => item.event.id)).not.toContain("q");
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats a repeated retraction as the newest tombstone", () => {
    vi.useFakeTimers();
    try {
      const agg = new Aggregator(100);
      const shown: ShowItem[] = [];
      agg.onShow = (item) => shown.push(item);
      for (let i = 0; i < TOMBSTONE_CAP; i++) agg.retract(`t${i}`, `pk-t${i}`);
      agg.retract("t0", "pk-t0");
      agg.retract("t1000", "pk-t1000");
      agg.push(noteEv("t0"), "wss://r1.example.com");
      agg.push(noteEv("t1"), "wss://r1.example.com");
      vi.advanceTimersByTime(100);
      expect(shown.map((i) => i.event.id)).toEqual(["t1"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Aggregator queued ids", () => {
  it("reports queued ids and queue changes on release and drain", async () => {
    const agg = new Aggregator(10);
    const changes: string[][] = [];
    agg.onQueueChanged = () => changes.push(agg.queuedIds());
    agg.canShow = () => false;
    agg.push(noteEv("q1"), "wss://r1.example.com");
    agg.push(noteEv("q2"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(agg.queuedIds()).toEqual(["q1", "q2"]);
    agg.canShow = () => true;
    agg.drain();
    expect(agg.queuedIds()).toEqual([]);
    expect(changes).toContainEqual(["q1"]);
    expect(changes).toContainEqual(["q1", "q2"]);
    expect(changes[changes.length - 1]).toEqual([]);
  });
});

describe("Aggregator stale items", () => {
  const staleEv = (id: string): NostrEvent => {
    const ev = noteEv(id);
    ev.created_at =
      Math.floor(Date.now() / 1000) -
      Math.ceil(staleLimitMs({ event: ev, deliveredBy: [] }, 10) / 1000) -
      3600;
    return ev;
  };

  it("shows stale items that arrive through replay", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.replay(staleEv("old"), ["wss://r1.example.com"]);
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems.map((i) => i.event.id)).toEqual(["old"]);
  });

  it("drops stale live items even after a stale replay was shown", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.replay(staleEv("replayed"), ["wss://r1.example.com"]);
    agg.push(staleEv("old"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems.map((i) => i.event.id)).toEqual(["replayed"]);
  });

  it("keeps stale allowance when a live copy arrives after replay", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    const ev = staleEv("old");
    agg.replay(ev, ["wss://r1.example.com"]);
    agg.push(ev, "wss://r2.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems.map((i) => i.event.id)).toEqual(["old"]);
    expect(shownItems[0].deliveredBy).toEqual(["wss://r1.example.com", "wss://r2.example.com"]);
  });

  it("grants stale allowance when replay follows a live copy still aggregating", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    const ev = staleEv("old");
    agg.push(ev, "wss://r1.example.com");
    expect(agg.replay(ev, ["wss://r2.example.com"])).toBe(true);
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems.map((i) => i.event.id)).toEqual(["old"]);
    expect(shownItems[0].deliveredBy).toEqual(["wss://r1.example.com", "wss://r2.example.com"]);
  });

  it("grants stale allowance when replay follows a live copy already queued", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    const ev = staleEv("old");
    agg.push(ev, "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(agg.replay(ev, ["wss://r1.example.com", "wss://r2.example.com"])).toBe(true);
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems.map((i) => i.event.id)).toEqual(["old"]);
    expect(shownItems[0].deliveredBy).toEqual(["wss://r1.example.com", "wss://r2.example.com"]);
  });

  it("replay of another item does not promote the queued live item", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    agg.push(staleEv("live"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(agg.replay(staleEv("buzz"), ["wss://r1.example.com"])).toBe(true);
    await vi.advanceTimersByTimeAsync(40);
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems.map((i) => i.event.id)).toEqual(["buzz"]);
  });

  it("does not grant stale allowance from a second live copy", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    const ev = staleEv("old");
    agg.push(ev, "wss://r1.example.com");
    agg.push(ev, "wss://r2.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems).toHaveLength(0);
  });

  it("defaults to dropping stale items", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.push(staleEv("old"), "wss://r1.example.com");
    await vi.advanceTimersByTimeAsync(40);
    expect(shownItems).toHaveLength(0);
  });
});

describe("Aggregator replay", () => {
  const A = "wss://r1.example.com";
  const B = "wss://r2.example.com";

  it("shows a released item again through replay, repeatedly", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.push(noteEv("a"), A);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown).toHaveLength(1);
    expect(agg.replay(noteEv("a"), [A, B])).toBe(true);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown).toHaveLength(2);
    expect(shown[1].deliveredBy).toEqual([A, B]);
    expect(agg.replay(noteEv("a"), [B])).toBe(true);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown).toHaveLength(3);
    expect(shown[2].deliveredBy).toEqual([B]);
  });

  it("shows an item through replay even if it was never released", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    expect(agg.replay(noteEv("a"), [A])).toBe(true);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown.map((i) => i.event.id)).toEqual(["a"]);
  });

  it("rejects replay with no relays and keeps the released record", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    const extra: string[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.onExtraCopy = (id) => extra.push(id);
    agg.push(noteEv("a"), A);
    await vi.advanceTimersByTimeAsync(40);
    expect(agg.replay(noteEv("a"), [])).toBe(false);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown).toHaveLength(1);
    agg.push(noteEv("a"), B);
    expect(extra).toEqual(["a"]);
  });

  it("does not resurrect an item deleted by its author", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.push(noteEv("a"), A);
    await vi.advanceTimersByTimeAsync(40);
    expect(agg.retract("a", "pk-a")).toBe(true);
    expect(agg.replay(noteEv("a"), [A])).toBe(false);
    expect(agg.retract("b", "pk-b")).toBe(false);
    expect(agg.replay(noteEv("b"), [A])).toBe(false);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown.map((i) => i.event.id)).toEqual(["a"]);
  });

  it("replays past a tombstone left by someone other than the author", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    expect(agg.retract("a", "pk-other")).toBe(false);
    expect(agg.replay(noteEv("a"), [A])).toBe(true);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown.map((i) => i.event.id)).toEqual(["a"]);
  });

  it("merges replay into the item still aggregating", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.push(noteEv("a"), A);
    expect(agg.replay(noteEv("a"), [B])).toBe(true);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown).toHaveLength(1);
    expect(shown[0].deliveredBy).toEqual([A, B]);
  });

  it("merges replay into the item waiting in the queue", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), A);
    await vi.advanceTimersByTimeAsync(40);
    expect(agg.replay(noteEv("a"), [B])).toBe(true);
    agg.canShow = () => true;
    agg.drain();
    expect(shown).toHaveLength(1);
    expect(shown[0].deliveredBy).toEqual([A, B]);
  });

  it("keeps live dedup unchanged around replay", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    const extra: [string, string][] = [];
    agg.onShow = (item) => shown.push(item);
    agg.onExtraCopy = (id, relay) => extra.push([id, relay]);
    agg.push(noteEv("a"), A);
    await vi.advanceTimersByTimeAsync(40);
    agg.push(noteEv("a"), B);
    expect(shown).toHaveLength(1);
    expect(extra).toEqual([["a", B]]);
    expect(agg.replay(noteEv("a"), [A])).toBe(true);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown).toHaveLength(2);
    agg.push(noteEv("a"), B);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown).toHaveLength(2);
    expect(extra).toEqual([
      ["a", B],
      ["a", B],
    ]);
  });
});

describe("Aggregator onDrop", () => {
  const A = "wss://r1.example.com";

  it("reports each item dropped from a full queue exactly once", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    const dropped: string[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.onDrop = (id) => dropped.push(id);
    agg.canShow = () => false;
    for (let i = 0; i < QUEUE_MAX + 2; i++) agg.push(noteEv(`q${i}`), A);
    await vi.advanceTimersByTimeAsync(40);
    expect(dropped).toEqual(["q0", "q1"]);
    agg.canShow = () => true;
    agg.drain();
    expect(shown).toHaveLength(QUEUE_MAX);
    expect(dropped).toEqual(["q0", "q1"]);
  });

  it("reports a stale item dropped in drain exactly once", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    const dropped: string[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.onDrop = (id) => dropped.push(id);
    const stale = noteEv("stale");
    stale.created_at =
      Math.floor(Date.now() / 1000) -
      Math.ceil(staleLimitMs({ event: stale, deliveredBy: [] }, 10) / 1000) -
      60;
    agg.push(stale, A);
    await vi.advanceTimersByTimeAsync(40);
    agg.drain();
    expect(shown).toHaveLength(0);
    expect(dropped).toEqual(["stale"]);
  });

  it("does not report shown items, even stale ones allowed through", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    const dropped: string[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.onDrop = (id) => dropped.push(id);
    const stale = noteEv("stale");
    stale.created_at = Math.floor(Date.now() / 1000) - 86400;
    agg.push(noteEv("fresh"), A);
    agg.replay(stale, [A]);
    await vi.advanceTimersByTimeAsync(40);
    expect(shown.map((i) => i.event.id)).toEqual(["fresh", "stale"]);
    expect(dropped).toEqual([]);
  });

  it("reports retracted pending and queued items, but not shown ones", async () => {
    const agg = new Aggregator(10);
    const dropped: string[] = [];
    agg.onDrop = (id) => dropped.push(id);
    agg.push(noteEv("pending"), A);
    agg.retract("pending", "pk-pending");
    agg.canShow = () => false;
    agg.push(noteEv("queued"), A);
    await vi.advanceTimersByTimeAsync(40);
    agg.retract("queued", "pk-queued");
    agg.canShow = () => true;
    agg.push(noteEv("shown"), A);
    await vi.advanceTimersByTimeAsync(40);
    agg.retract("shown", "pk-shown");
    agg.drain();
    expect(dropped).toEqual(["pending", "queued"]);
  });

  it("does not report a retraction from someone other than the author", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    const dropped: string[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.onDrop = (id) => dropped.push(id);
    agg.push(noteEv("pending"), A);
    agg.retract("pending", "pk-other");
    agg.canShow = () => false;
    agg.push(noteEv("queued"), A);
    await vi.advanceTimersByTimeAsync(40);
    agg.retract("queued", "pk-other");
    expect(dropped).toEqual([]);
    agg.canShow = () => true;
    agg.drain();
    expect(shown.map((i) => i.event.id)).toEqual(["pending", "queued"]);
    expect(dropped).toEqual([]);
  });

  it("reports pending and queued items dropped by removeRelay exactly once", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    const dropped: string[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.onDrop = (id) => dropped.push(id);
    agg.canShow = () => false;
    agg.push(noteEv("queued"), A);
    agg.push(noteEv("kept-queued"), A);
    agg.push(noteEv("kept-queued"), "wss://r2.example.com");
    await vi.advanceTimersByTimeAsync(40);
    agg.push(noteEv("pending"), A);
    agg.push(noteEv("kept-pending"), A);
    agg.push(noteEv("kept-pending"), "wss://r2.example.com");
    agg.removeRelay(A);
    expect(dropped).toEqual(["pending", "queued"]);
    agg.removeRelay(A);
    expect(dropped).toEqual(["pending", "queued"]);
    agg.canShow = () => true;
    await vi.advanceTimersByTimeAsync(40);
    agg.drain();
    expect(shown.map((i) => i.event.id)).toEqual(["kept-queued", "kept-pending"]);
    expect(dropped).toEqual(["pending", "queued"]);
  });

  it("reports pending and queued items dropped by dropBacklog exactly once", async () => {
    const agg = new Aggregator(10);
    const shown: ShowItem[] = [];
    const dropped: string[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.onDrop = (id) => dropped.push(id);
    agg.push(noteEv("shown"), A);
    await vi.advanceTimersByTimeAsync(40);
    agg.canShow = () => false;
    agg.push(noteEv("queued"), A);
    await vi.advanceTimersByTimeAsync(40);
    agg.push(noteEv("pending"), A);
    agg.dropBacklog();
    expect(dropped).toEqual(["pending", "queued"]);
    agg.dropBacklog();
    expect(dropped).toEqual(["pending", "queued"]);
    agg.canShow = () => true;
    await vi.advanceTimersByTimeAsync(40);
    agg.drain();
    expect(shown.map((i) => i.event.id)).toEqual(["shown"]);
    expect(dropped).toEqual(["pending", "queued"]);
  });
});
