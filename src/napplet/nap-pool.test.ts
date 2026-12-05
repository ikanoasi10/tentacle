import { describe, expect, it } from "vitest";
import type { NostrEvent } from "../types";
import { UNKNOWN_RELAY } from "../core/pool";
import { NapPool } from "./nap-pool";
import type { NappletFilter, NappletRelay, NappletRelayResult } from "./types";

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

class FakeRelay implements NappletRelay {
  subs: {
    filters: NappletFilter[];
    onEvent: (r: NappletRelayResult) => void;
    onEose?: () => void;
    closed: boolean;
  }[] = [];
  queryImpl: (filters: NappletFilter[]) => NappletRelayResult[] = () => [];

  subscribe(
    filters: NappletFilter[],
    onEvent: (r: NappletRelayResult) => void,
    onEose?: () => void,
  ): { close(): void } {
    const rec = { filters, onEvent, onEose, closed: false };
    this.subs.push(rec);
    return {
      close: () => {
        rec.closed = true;
      },
    };
  }

  query(filters: NappletFilter[]): Promise<NappletRelayResult[]> {
    return Promise.resolve(this.queryImpl(filters));
  }

  push(result: NappletRelayResult): void {
    for (const s of this.subs) if (!s.closed) s.onEvent(result);
  }
}

describe("NapPool", () => {
  it("fans an event out to every relay in its hints and reports new relays", () => {
    const relay = new FakeRelay();
    const pool = new NapPool(relay);
    const seen: [string, string][] = [];
    const statuses: string[] = [];
    pool.onEvent = (e, r) => seen.push([e.id, r]);
    pool.onStatus = (url) => statuses.push(url);
    pool.setRelays([]);
    relay.push({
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
    const relay = new FakeRelay();
    const pool = new NapPool(relay);
    const seen: string[] = [];
    const statuses: string[] = [];
    pool.onEvent = (_e, r) => seen.push(r);
    pool.onStatus = (url) => statuses.push(url);
    pool.setRelays([]);
    relay.push({ event: ev(1, "n1") });
    expect(seen).toEqual([UNKNOWN_RELAY]);
    expect(statuses).not.toContain(UNKNOWN_RELAY);
    expect(pool.statusOf(UNKNOWN_RELAY)).toBe("open");
  });

  it("resubscribes with the author filter when the feed changes", () => {
    const relay = new FakeRelay();
    const pool = new NapPool(relay);
    pool.setRelays([]);
    pool.setFeedAuthors(["b".repeat(64)]);
    expect(relay.subs.length).toBe(2);
    expect(relay.subs[0].closed).toBe(true);
    expect(relay.subs[1].filters[0]).toMatchObject({ kinds: [1], authors: ["b".repeat(64)] });
    expect(pool.acceptsNote("b".repeat(64))).toBe(true);
    expect(pool.acceptsNote("c".repeat(64))).toBe(false);
  });

  it("answers profile wants through query and settles", async () => {
    const relay = new FakeRelay();
    relay.queryImpl = () => [{ event: ev(0, "p1") }];
    const pool = new NapPool(relay);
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
  });

  it("delivers the latest contacts and relay list events", async () => {
    const relay = new FakeRelay();
    relay.queryImpl = (filters) => {
      const kind = (filters[0].kinds as number[])[0];
      return [{ event: ev(kind, `k${kind}`, 5) }, { event: ev(kind, `old${kind}`, 1) }];
    };
    const pool = new NapPool(relay);
    const got: string[] = [];
    pool.onContacts = (e) => got.push(e.id);
    pool.onRelayList = (e) => got.push(e.id);
    pool.wantContacts("a".repeat(64));
    pool.wantRelayList("a".repeat(64));
    await new Promise((r) => setTimeout(r, 0));
    expect(got.sort()).toEqual(["k10002", "k3"]);
  });
  it("passes an eose callback when subscribing", () => {
    const relay = new FakeRelay();
    const pool = new NapPool(relay);
    pool.setRelays([]);
    expect(typeof relay.subs[0].onEose).toBe("function");
  });
});
