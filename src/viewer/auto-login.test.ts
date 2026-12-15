import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoLoginControl, type Nip07Like } from "./auto-login";

const PK = "a".repeat(64);
const PK2 = "b".repeat(64);

function harness() {
  const applied: string[] = [];
  const clears: number[] = [];
  const misses: number[] = [];
  const state: { nostr: Nip07Like | undefined; handler: ((t: string | undefined) => void) | null } =
    { nostr: undefined, handler: null };
  const unlisten = vi.fn();
  const listen = vi.fn((handler: (type: string | undefined) => void) => {
    state.handler = handler;
    return () => unlisten();
  });
  const control = new AutoLoginControl({
    nostr: () => state.nostr,
    apply: (pk) => applied.push(pk),
    clearOwn: () => clears.push(1),
    miss: () => misses.push(1),
    listen,
  });
  return { control, applied, clears, misses, state, listen, unlisten };
}

function nostrReturning(pk: string) {
  return { getPublicKey: vi.fn(async () => pk) };
}

beforeEach(() => {
  vi.stubGlobal("window", globalThis);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AutoLoginControl initial attempt", () => {
  it("applies the public key when window.nostr is already present", async () => {
    const h = harness();
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    h.control.start();
    await vi.waitFor(() => expect(h.applied).toEqual([PK]));
    expect(nostr.getPublicKey).toHaveBeenCalledTimes(1);
    expect(h.misses).toEqual([]);
    expect(h.clears).toEqual([]);
  });

  it("starting twice neither resubscribes nor refetches", async () => {
    const h = harness();
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    h.control.start();
    h.control.start();
    await vi.waitFor(() => expect(h.applied).toEqual([PK]));
    expect(h.listen).toHaveBeenCalledTimes(1);
    expect(nostr.getPublicKey).toHaveBeenCalledTimes(1);
  });

  it("waits for window.nostr to appear, polling every 250ms", async () => {
    const h = harness();
    h.control.start();
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    await vi.advanceTimersByTimeAsync(249);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(nostr.getPublicKey).toHaveBeenCalledTimes(1);
    expect(h.applied).toEqual([PK]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(nostr.getPublicKey).toHaveBeenCalledTimes(1);
  });

  it("gives up waiting after 12000ms and reports a miss", async () => {
    const h = harness();
    h.control.start();
    await vi.advanceTimersByTimeAsync(11999);
    expect(h.misses).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.misses).toEqual([1]);
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    await vi.advanceTimersByTimeAsync(5000);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    expect(h.applied).toEqual([]);
    expect(h.misses).toEqual([1]);
  });

  it("still applies when window.nostr appears at the last poll before the deadline", async () => {
    const h = harness();
    h.control.start();
    await vi.advanceTimersByTimeAsync(11750);
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    await vi.advanceTimersByTimeAsync(250);
    expect(h.applied).toEqual([PK]);
    expect(h.misses).toEqual([]);
  });

  it("reports a miss and does not retry when getPublicKey rejects", async () => {
    const h = harness();
    const nostr = { getPublicKey: vi.fn(async () => Promise.reject(new Error("denied"))) };
    h.state.nostr = nostr;
    h.control.start();
    await vi.waitFor(() => expect(h.misses).toEqual([1]));
    await vi.advanceTimersByTimeAsync(20000);
    expect(nostr.getPublicKey).toHaveBeenCalledTimes(1);
    expect(h.applied).toEqual([]);
  });

  it("reports a miss when getPublicKey resolves to an empty string", async () => {
    const h = harness();
    h.state.nostr = nostrReturning("");
    h.control.start();
    await vi.waitFor(() => expect(h.misses).toEqual([1]));
    expect(h.applied).toEqual([]);
  });
});

describe("AutoLoginControl nlAuth events", () => {
  it("fetches and applies on login and signup, ignoring other types", async () => {
    const h = harness();
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    h.control.start();
    await vi.waitFor(() => expect(h.applied).toEqual([PK]));
    h.state.nostr = nostrReturning(PK2);
    h.state.handler?.("login");
    await vi.waitFor(() => expect(h.applied).toEqual([PK, PK2]));
    h.state.handler?.("signup");
    await vi.waitFor(() => expect(h.applied).toEqual([PK, PK2, PK2]));
    h.state.handler?.("other");
    h.state.handler?.(undefined);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.applied).toEqual([PK, PK2, PK2]);
    expect(h.clears).toEqual([]);
  });

  it("fetches on login even after the initial attempt failed", async () => {
    const h = harness();
    h.state.nostr = { getPublicKey: vi.fn(async () => Promise.reject(new Error("denied"))) };
    h.control.start();
    await vi.waitFor(() => expect(h.misses).toEqual([1]));
    h.state.nostr = nostrReturning(PK);
    h.state.handler?.("login");
    await vi.waitFor(() => expect(h.applied).toEqual([PK]));
  });

  it("waits for window.nostr after a login event that arrives before it", async () => {
    const h = harness();
    h.control.start();
    await vi.advanceTimersByTimeAsync(12000);
    expect(h.misses).toEqual([1]);
    h.state.handler?.("login");
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    await vi.advanceTimersByTimeAsync(250);
    expect(h.applied).toEqual([PK]);
    expect(nostr.getPublicKey).toHaveBeenCalledTimes(1);
  });

  it("does not fetch twice when login arrives during the initial wait", async () => {
    const h = harness();
    h.control.start();
    h.state.handler?.("login");
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    await vi.advanceTimersByTimeAsync(250);
    expect(nostr.getPublicKey).toHaveBeenCalledTimes(1);
    expect(h.applied).toEqual([PK]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(nostr.getPublicKey).toHaveBeenCalledTimes(1);
    expect(h.applied).toEqual([PK]);
  });

  it("clears its own key on logout only", async () => {
    const h = harness();
    h.state.nostr = nostrReturning(PK);
    h.control.start();
    await vi.waitFor(() => expect(h.applied).toEqual([PK]));
    h.state.handler?.("logout");
    expect(h.clears).toEqual([1]);
    expect(h.misses).toEqual([]);
  });
});

describe("AutoLoginControl stop and restart", () => {
  it("unsubscribes and cancels the appearance wait on stop", async () => {
    const h = harness();
    h.control.start();
    h.control.stop();
    expect(h.unlisten).toHaveBeenCalledTimes(1);
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    await vi.advanceTimersByTimeAsync(20000);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    expect(h.misses).toEqual([]);
  });

  it("ignores auth events delivered after stop", async () => {
    const h = harness();
    h.state.nostr = nostrReturning(PK);
    h.control.start();
    await vi.waitFor(() => expect(h.applied).toEqual([PK]));
    h.control.stop();
    h.state.handler?.("logout");
    h.state.handler?.("login");
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.clears).toEqual([]);
    expect(h.applied).toEqual([PK]);
  });

  it("discards an in-flight fetch that resolves after stop", async () => {
    const h = harness();
    const gate: { resolve: (pk: string) => void } = { resolve: () => {} };
    h.state.nostr = {
      getPublicKey: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            gate.resolve = resolve;
          }),
      ),
    };
    h.control.start();
    h.control.stop();
    gate.resolve(PK);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.applied).toEqual([]);
    expect(h.misses).toEqual([]);
  });

  it("discards a stale fetch when restarted before it resolves", async () => {
    const h = harness();
    const gates: ((pk: string) => void)[] = [];
    h.state.nostr = {
      getPublicKey: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            gates.push(resolve);
          }),
      ),
    };
    h.control.start();
    h.control.stop();
    h.control.start();
    expect(h.listen).toHaveBeenCalledTimes(2);
    gates[0]?.(PK);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.applied).toEqual([]);
    gates[1]?.(PK2);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.applied).toEqual([PK2]);
  });

  it("discards an in-flight fetch that rejects after stop", async () => {
    const h = harness();
    const gate: { reject: (e: Error) => void } = { reject: () => {} };
    h.state.nostr = {
      getPublicKey: vi.fn(
        () =>
          new Promise<string>((_resolve, reject) => {
            gate.reject = reject;
          }),
      ),
    };
    h.control.start();
    h.control.stop();
    gate.reject(new Error("denied"));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.applied).toEqual([]);
    expect(h.misses).toEqual([]);
  });

  it("retries on restart after a failed attempt", async () => {
    const h = harness();
    h.state.nostr = { getPublicKey: vi.fn(async () => Promise.reject(new Error("denied"))) };
    h.control.start();
    await vi.waitFor(() => expect(h.misses).toEqual([1]));
    h.control.stop();
    h.state.nostr = nostrReturning(PK);
    h.control.start();
    await vi.waitFor(() => expect(h.applied).toEqual([PK]));
  });

  it("stopping before starting is a no-op", () => {
    const h = harness();
    h.control.stop();
    expect(h.unlisten).not.toHaveBeenCalled();
  });
});
