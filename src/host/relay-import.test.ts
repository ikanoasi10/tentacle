import { describe, expect, it, vi } from "vitest";
import { flush } from "../test-helpers";
import type { FetchedReadRelays } from "./read-relays";
import { RelayImport } from "./relay-import";

function setup(fetch: () => Promise<FetchedReadRelays>) {
  const state = { pubkey: undefined as string | undefined, clearing: false };
  const launchLogin = vi.fn();
  const mergeRelays = vi.fn();
  const applyRelayList = vi.fn();
  const busy: boolean[] = [];
  const relayImport = new RelayImport({
    pubkey: () => state.pubkey,
    currentRelays: () => [],
    blocked: () => state.clearing,
    launchLogin,
    fetch,
    applyRelayList,
    mergeRelays,
    onBusyChange: (value) => busy.push(value),
  });
  return { state, launchLogin, mergeRelays, applyRelayList, busy, relayImport };
}

describe("RelayImport", () => {
  it("launches login first and imports once a pubkey arrives", async () => {
    const event = { id: "event" } as FetchedReadRelays["event"];
    const fetch = vi.fn(async () => ({ urls: ["wss://relay.example.com"], event }));
    const { state, launchLogin, mergeRelays, applyRelayList, busy, relayImport } = setup(fetch);
    relayImport.easyAdd();
    expect(launchLogin).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
    state.pubkey = "a".repeat(64);
    relayImport.resumeAfterLogin();
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(applyRelayList).toHaveBeenCalledWith(event);
    expect(mergeRelays).toHaveBeenCalledWith(["wss://relay.example.com"]);
    expect(busy).toEqual([true, false]);
    expect(relayImport.busy).toBe(false);
  });

  it("does not import twice while one import is running", async () => {
    let finish: (value: FetchedReadRelays) => void = () => {};
    const fetch = vi.fn(
      () =>
        new Promise<FetchedReadRelays>((resolve) => {
          finish = resolve;
        }),
    );
    const { state, mergeRelays, relayImport } = setup(fetch);
    state.pubkey = "b".repeat(64);
    relayImport.easyAdd();
    relayImport.easyAdd();
    expect(fetch).toHaveBeenCalledTimes(1);
    finish({ urls: [], event: null });
    await flush();
    expect(mergeRelays).toHaveBeenCalledTimes(1);
  });

  it("discards a result that arrives after cancel", async () => {
    let finish: (value: FetchedReadRelays) => void = () => {};
    const fetch = vi.fn(
      () =>
        new Promise<FetchedReadRelays>((resolve) => {
          finish = resolve;
        }),
    );
    const { state, mergeRelays, busy, relayImport } = setup(fetch);
    state.pubkey = "c".repeat(64);
    relayImport.easyAdd();
    relayImport.cancel();
    finish({ urls: ["wss://relay.example.com"], event: null });
    await flush();
    expect(mergeRelays).not.toHaveBeenCalled();
    expect(busy).toEqual([true, false]);
  });

  it("does not import while clearing", async () => {
    const fetch = vi.fn(async () => ({ urls: [], event: null }));
    const { state, relayImport } = setup(fetch);
    state.pubkey = "d".repeat(64);
    state.clearing = true;
    relayImport.easyAdd();
    await flush();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("RelayImport failure paths", () => {
  it("restores busy when the fetch fails", async () => {
    const fetch = vi.fn(async () => {
      throw new Error("offline");
    });
    const { state, busy, relayImport } = setup(fetch);
    state.pubkey = "e".repeat(64);
    relayImport.easyAdd();
    await flush();
    expect(busy).toEqual([true, false]);
    expect(relayImport.busy).toBe(false);
  });

  it("keeps busy consistent when merging throws", async () => {
    const fetch = vi.fn(async () => ({ urls: ["wss://relay.example.com"], event: null }));
    const { state, mergeRelays, busy, relayImport } = setup(fetch);
    mergeRelays.mockImplementation(() => {
      throw new Error("clearing");
    });
    state.pubkey = "f".repeat(64);
    relayImport.easyAdd();
    await flush();
    expect(busy).toEqual([true, false]);
  });

  it("discards a result for a pubkey that changed mid-import", async () => {
    let finish: (value: FetchedReadRelays) => void = () => {};
    const fetch = vi.fn(
      () =>
        new Promise<FetchedReadRelays>((resolve) => {
          finish = resolve;
        }),
    );
    const { state, mergeRelays, relayImport } = setup(fetch);
    state.pubkey = "a".repeat(64);
    relayImport.easyAdd();
    state.pubkey = "b".repeat(64);
    finish({ urls: ["wss://relay.example.com"], event: null });
    await flush();
    expect(mergeRelays).not.toHaveBeenCalled();
  });

  it("does not resume after the pending import is disarmed", async () => {
    const fetch = vi.fn(async () => ({ urls: [], event: null }));
    const { state, relayImport } = setup(fetch);
    relayImport.easyAdd();
    relayImport.disarmPending();
    state.pubkey = "c".repeat(64);
    relayImport.resumeAfterLogin();
    await flush();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("RelayImport state", () => {
  it("starts idle with nothing pending", () => {
    const fetch = vi.fn(async () => ({ urls: [], event: null }));
    const { state, relayImport } = setup(fetch);
    expect(relayImport.busy).toBe(false);
    state.pubkey = "a".repeat(64);
    relayImport.resumeAfterLogin();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("advances the generation on cancel and aborts the fetch", async () => {
    const fetch = vi.fn(() => new Promise<FetchedReadRelays>(() => {}));
    const { state, relayImport } = setup(fetch);
    state.pubkey = "a".repeat(64);
    relayImport.easyAdd();
    const signal = (fetch.mock.calls[0] as unknown[])[2] as AbortSignal;
    expect(signal.aborted).toBe(false);
    relayImport.cancel();
    expect(signal.aborted).toBe(true);
    expect(relayImport.generation).toBeGreaterThan(0);
    const generation = relayImport.generation;
    relayImport.cancel();
    expect(relayImport.generation).toBe(generation + 1);
  });

  it("resumes only once per armed import", async () => {
    const fetch = vi.fn(async () => ({ urls: [], event: null }));
    const { state, relayImport } = setup(fetch);
    relayImport.easyAdd();
    state.pubkey = "a".repeat(64);
    relayImport.resumeAfterLogin();
    await flush();
    relayImport.resumeAfterLogin();
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("expires an armed import that never logs in", () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(async () => ({ urls: [], event: null }));
      const { state, relayImport } = setup(fetch);
      relayImport.easyAdd();
      vi.advanceTimersByTime(120_000);
      state.pubkey = "a".repeat(64);
      relayImport.resumeAfterLogin();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("re-arming restarts the expiry window", () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(async () => ({ urls: [], event: null }));
      const { state, relayImport } = setup(fetch);
      relayImport.easyAdd();
      vi.advanceTimersByTime(100_000);
      relayImport.easyAdd();
      vi.advanceTimersByTime(100_000);
      state.pubkey = "a".repeat(64);
      relayImport.resumeAfterLogin();
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resuming disarms the expiry timer for the next arm", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(async () => ({ urls: [], event: null }));
      const { state, relayImport } = setup(fetch);
      relayImport.easyAdd();
      vi.advanceTimersByTime(100_000);
      state.pubkey = "a".repeat(64);
      relayImport.resumeAfterLogin();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      state.pubkey = undefined;
      relayImport.easyAdd();
      vi.advanceTimersByTime(30_000);
      state.pubkey = "a".repeat(64);
      relayImport.resumeAfterLogin();
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("RelayImport guards", () => {
  it("cancels cleanly before any import ran", () => {
    const fetch = vi.fn(async () => ({ urls: [], event: null }));
    const { relayImport } = setup(fetch);
    expect(() => relayImport.cancel()).not.toThrow();
  });

  it("does not import when login produced no pubkey", async () => {
    const fetch = vi.fn(async () => ({ urls: [], event: null }));
    const { busy, relayImport } = setup(fetch);
    relayImport.easyAdd();
    relayImport.resumeAfterLogin();
    await flush();
    expect(fetch).not.toHaveBeenCalled();
    expect(busy).toEqual([]);
  });

  it("does not apply a relay list when none was found", async () => {
    const fetch = vi.fn(async () => ({ urls: ["wss://relay.example.com"], event: null }));
    const { state, applyRelayList, mergeRelays, relayImport } = setup(fetch);
    state.pubkey = "a".repeat(64);
    relayImport.easyAdd();
    await flush();
    expect(applyRelayList).not.toHaveBeenCalled();
    expect(mergeRelays).toHaveBeenCalledWith(["wss://relay.example.com"]);
  });

  it("keeps the newer import when the cancelled one settles", async () => {
    const finishes: ((value: FetchedReadRelays) => void)[] = [];
    const fetch = vi.fn(
      () =>
        new Promise<FetchedReadRelays>((resolve) => {
          finishes.push(resolve);
        }),
    );
    const { state, relayImport } = setup(fetch);
    state.pubkey = "a".repeat(64);
    relayImport.easyAdd();
    relayImport.cancel();
    relayImport.easyAdd();
    finishes[0]?.({ urls: [], event: null });
    await flush();
    relayImport.easyAdd();
    expect(fetch).toHaveBeenCalledTimes(2);
    const signal = (fetch.mock.calls[1] as unknown[])[2] as AbortSignal;
    relayImport.cancel();
    expect(signal.aborted).toBe(true);
    finishes[1]?.({ urls: [], event: null });
    await flush();
  });

  it("does not abort a completed import on cancel", async () => {
    const fetch = vi.fn(async () => ({ urls: [], event: null }));
    const { state, relayImport } = setup(fetch);
    state.pubkey = "a".repeat(64);
    relayImport.easyAdd();
    await flush();
    const signal = (fetch.mock.calls[0] as unknown[])[2] as AbortSignal;
    relayImport.cancel();
    expect(signal.aborted).toBe(false);
  });
});
