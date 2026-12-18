import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchMaxSubscriptions,
  parseMaxSubscriptions,
  relayInfoUrl,
  subAllowances,
} from "./relay-info";

describe("relayInfoUrl", () => {
  it("maps wss to https and ws to http", () => {
    expect(relayInfoUrl("wss://relay.example.com")).toBe("https://relay.example.com/");
    expect(relayInfoUrl("wss://relay.example.com/nostr")).toBe("https://relay.example.com/nostr");
    expect(relayInfoUrl("ws://localhost:8080")).toBe("http://localhost:8080/");
  });

  it("rejects non-relay URLs", () => {
    expect(relayInfoUrl("https://example.com")).toBeNull();
    expect(relayInfoUrl("not a url")).toBeNull();
  });
});

describe("parseMaxSubscriptions", () => {
  it("reads limitation.max_subscriptions", () => {
    expect(parseMaxSubscriptions({ limitation: { max_subscriptions: 25 } })).toBe(25);
    expect(parseMaxSubscriptions({ limitation: { max_subscriptions: 25.9 } })).toBe(25);
  });

  it("treats a missing limit as unpublished and invalid values as unknown", () => {
    expect(parseMaxSubscriptions({})).toBeNull();
    expect(parseMaxSubscriptions({ limitation: {} })).toBeNull();
    expect(parseMaxSubscriptions({ limitation: { max_subscriptions: 0 } })).toBeUndefined();
    expect(parseMaxSubscriptions({ limitation: { max_subscriptions: -3 } })).toBeUndefined();
    expect(parseMaxSubscriptions({ limitation: { max_subscriptions: "25" } })).toBeUndefined();
    expect(parseMaxSubscriptions(null)).toBeUndefined();
    expect(parseMaxSubscriptions("doc")).toBeUndefined();
    expect(parseMaxSubscriptions([])).toBeUndefined();
    expect(parseMaxSubscriptions({ limitation: [] })).toBeUndefined();
    expect(parseMaxSubscriptions({ limitation: "x" })).toBeUndefined();
    expect(parseMaxSubscriptions({ limitation: 5 })).toBeUndefined();
  });
});

describe("subAllowances", () => {
  const needs = { main: 2, meta: 2, prof: 4, react: 1 };

  it("grants everything when the limit is unknown or large", () => {
    expect(subAllowances(null, needs)).toEqual(needs);
    expect(subAllowances(10, needs)).toEqual(needs);
    expect(subAllowances(9, needs)).toEqual(needs);
  });

  it("cuts reactions first, then profile, meta, and main", () => {
    expect(subAllowances(8, needs)).toEqual({ main: 2, meta: 2, prof: 4, react: 0 });
    expect(subAllowances(5, needs)).toEqual({ main: 2, meta: 2, prof: 1, react: 0 });
    expect(subAllowances(3, needs)).toEqual({ main: 2, meta: 1, prof: 0, react: 0 });
    expect(subAllowances(1, needs)).toEqual({ main: 1, meta: 0, prof: 0, react: 0 });
  });
});

describe("fetchMaxSubscriptions", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches the information document with the nostr accept header", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 7 } }),
    }));
    vi.stubGlobal("fetch", fetchFn);
    await expect(fetchMaxSubscriptions("wss://relay.example.com")).resolves.toBe(7);
    expect(fetchFn).toHaveBeenCalledWith(
      "https://relay.example.com/",
      expect.objectContaining({
        headers: { Accept: "application/nostr+json" },
      }),
    );
  });

  it("returns undefined on http errors and network failures", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: false, json: async () => ({}) }));
    await expect(fetchMaxSubscriptions("wss://relay.example.com")).resolves.toBeUndefined();
    vi.stubGlobal("fetch", async () => {
      throw new Error("down");
    });
    await expect(fetchMaxSubscriptions("wss://relay.example.com")).resolves.toBeUndefined();
  });

  it("returns null when the document publishes no subscription limit", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      json: async () => ({ supported_nips: [1, 11] }),
    }));
    await expect(fetchMaxSubscriptions("wss://relay.example.com")).resolves.toBeNull();
  });

  it("does not fetch for non-relay URLs", async () => {
    const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchFn);
    await expect(fetchMaxSubscriptions("https://example.com")).resolves.toBeUndefined();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("relay-info mutation-gap coverage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects a non-object document even when it carries a limitation property", () => {
    const doc = Object.assign(() => {}, { limitation: { max_subscriptions: 5 } });
    expect(parseMaxSubscriptions(doc)).toBeUndefined();
  });

  it("returns undefined when limitation is null", () => {
    expect(parseMaxSubscriptions({ limitation: null })).toBeUndefined();
  });

  it("returns undefined for non-finite limits", () => {
    expect(parseMaxSubscriptions({ limitation: { max_subscriptions: NaN } })).toBeUndefined();
    expect(parseMaxSubscriptions({ limitation: { max_subscriptions: Infinity } })).toBeUndefined();
  });

  it("accepts a limit of exactly one", () => {
    expect(parseMaxSubscriptions({ limitation: { max_subscriptions: 1 } })).toBe(1);
  });

  it("ignores the body of an error response", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: false,
      json: async () => ({ limitation: { max_subscriptions: 7 } }),
    }));
    await expect(fetchMaxSubscriptions("wss://relay.example.com")).resolves.toBeUndefined();
  });
});
