import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoLoginControl, type Nip07Like } from "./auto-login";

const PK = "a".repeat(64);
const PK2 = "b".repeat(64);

function harness() {
  const applied: string[] = [];
  const misses: number[] = [];
  const state: { nostr: Nip07Like | undefined } = { nostr: undefined };
  const control = new AutoLoginControl({
    nostr: () => state.nostr,
    apply: (pk) => applied.push(pk),
    miss: () => misses.push(1),
  });
  return { control, applied, misses, state };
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
  });

  it("starting twice does not refetch", async () => {
    const h = harness();
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    h.control.start();
    h.control.start();
    await vi.waitFor(() => expect(h.applied).toEqual([PK]));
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

describe("AutoLoginControl stop and restart", () => {
  it("cancels the appearance wait on stop", async () => {
    const h = harness();
    h.control.start();
    h.control.stop();
    const nostr = nostrReturning(PK);
    h.state.nostr = nostr;
    await vi.advanceTimersByTimeAsync(20000);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    expect(h.misses).toEqual([]);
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

  it("stopping before starting is a no-op, and start still works after it", async () => {
    const h = harness();
    h.control.stop();
    h.state.nostr = nostrReturning(PK);
    h.control.start();
    await vi.waitFor(() => expect(h.applied).toEqual([PK]));
  });
});
