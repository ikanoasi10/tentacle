import { describe, expect, it } from "vitest";

import { HOLD_MAX_MS, LINES_MS, MAX_CARDS, QUEUE_MAX } from "../constants";
import { Aggregator, staleLimitMs } from "./aggregator";
import { holdMsForLength, readableLength } from "./text";

import { type ShowItem } from "../types";

(globalThis as unknown as { window: unknown }).window = globalThis;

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Aggregator", () => {
  it("adds relays from copies that arrive while the item waits in the queue", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), "wss://r1.example.com");
    await sleep(40);
    agg.push(noteEv("a"), "wss://r2.example.com");
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems).toHaveLength(1);
    expect(shownItems[0].relays).toEqual(["wss://r1.example.com", "wss://r2.example.com"]);
  });

  it("routes copies to onExtraCopy once the item is on display", async () => {
    const agg = new Aggregator(10);
    const extra: [string, string][] = [];
    agg.onExtraCopy = (id, relay) => extra.push([id, relay]);
    agg.push(noteEv("b"), "wss://r1.example.com");
    await sleep(40);
    agg.push(noteEv("b"), "wss://r2.example.com");
    expect(extra).toEqual([["b", "wss://r2.example.com"]]);
  });

  it("does not resurrect items dropped from a full queue", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    for (let i = 0; i < 31; i++) agg.push(noteEv(`e${i}`), "wss://r1.example.com");
    await sleep(40);
    agg.push(noteEv("e0"), "wss://r2.example.com");
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems.map((i) => i.event.id)).not.toContain("e0");
    expect(shownItems).toHaveLength(30);
  });

  it("drops aggregating items on dropBacklog", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.push(noteEv("c"), "wss://r1.example.com");
    agg.dropBacklog();
    await sleep(40);
    expect(shownItems).toHaveLength(0);
    agg.push(noteEv("c"), "wss://r1.example.com");
    await sleep(40);
    expect(shownItems).toHaveLength(1);
  });

  it("drops queued items on dropBacklog", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("d"), "wss://r1.example.com");
    await sleep(40);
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
    await sleep(40);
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
    await sleep(70);
    expect(shown).toEqual([]);
  });

  it("keeps a pending post with the removed relay struck from its list", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.push(noteEv("a"), A);
    agg.push(noteEv("a"), B);
    agg.removeRelay(A);
    await sleep(70);
    expect(shown.map((i) => i.relays)).toEqual([[B]]);
  });

  it("drops a queued post whose only relay is removed", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), A);
    await sleep(70);
    agg.removeRelay(A);
    agg.canShow = () => true;
    agg.drain();
    expect(shown).toEqual([]);
  });

  it("keeps a queued post with the removed relay struck from its list", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), A);
    agg.push(noteEv("a"), B);
    await sleep(70);
    agg.removeRelay(A);
    agg.canShow = () => true;
    agg.drain();
    expect(shown.map((i) => i.relays)).toEqual([[B]]);
  });
});

describe("Aggregator stale drop", () => {
  const itemOf = (ev: NostrEvent): ShowItem => ({ event: ev, relays: ["wss://r1.example.com"] });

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
    await sleep(40);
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
    await sleep(40);
    expect(shownItems.map((i) => i.event.id)).toEqual(["fresh"]);
  });
});
