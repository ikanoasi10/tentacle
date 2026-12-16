import { beforeAll, describe, expect, it, vi } from "vitest";
import type { PoolLike } from "../../core/pool";
import type { ProfileStore, RelayListStore } from "../../core/stores";
import type { NostrEvent } from "../../types";
import { ProfileControl } from "./profiles";

const outbox = vi.hoisted(() => ({
  listEv: null as NostrEvent | null,
}));

vi.mock("../../core/query", () => ({
  fetchProfilesViaOutbox: async (
    _bootstrap: string[],
    _pubkeys: string[],
    _onProfile: (ev: NostrEvent) => void,
    _cachedLists: unknown,
    onList?: (ev: NostrEvent) => void,
  ) => {
    if (outbox.listEv) onList?.(outbox.listEv);
    return { lists: 1, profiles: 0 };
  },
}));

beforeAll(() => {
  (globalThis as unknown as { window: unknown }).window = globalThis;
});

describe("ProfileControl relay list notification", () => {
  it("notifies on cache load and on outbox arrival", async () => {
    const pk = "a".repeat(64);
    const rec = {
      pubkey: pk,
      relays: ["wss://w1.example.com"],
      createdAt: 100,
      eventId: "ev-old",
      fetchedAt: Date.now() - 8 * 24 * 3600 * 1000,
    };
    outbox.listEv = {
      id: "ev-new",
      pubkey: pk,
      created_at: 200,
      kind: 10002,
      tags: [["r", "wss://w1.example.com"]],
      content: "",
      sig: "s",
    };
    const notified: string[] = [];
    const put = vi.fn();
    const control = new ProfileControl({
      profiles: {
        get: () => ({
          pubkey: pk,
          name: "Alice",
          createdAt: 100,
          eventId: "ev-p",
          fetchedAt: Date.now(),
        }),
        load: async () => undefined,
        missAt: async () => undefined,
      } as unknown as ProfileStore,
      relayLists: {
        get: () => rec,
        load: async () => rec,
        put,
      } as unknown as RelayListStore,
      pool: () => ({ wantProfiles: () => {} }) as unknown as PoolLike,
      directProfileFetch: () => true,
      relays: () => ["wss://r0.example.com"],
      onRelayList: (pubkey) => notified.push(pubkey),
    });
    try {
      await control.ensure(pk);
      await vi.waitFor(() => expect(notified).toEqual([pk, pk]), { timeout: 5000, interval: 50 });
      expect(put).toHaveBeenCalledWith(outbox.listEv);
    } finally {
      outbox.listEv = null;
      control.stop();
    }
  });
});

describe("ProfileControl drainAwaiting", () => {
  it("drains only the settled pubkeys and keeps the rest awaiting", async () => {
    const wanted: string[][] = [];
    const control = new ProfileControl({
      profiles: {
        get: () => undefined,
        load: async () => undefined,
        missAt: async () => undefined,
      } as unknown as ProfileStore,
      relayLists: {} as RelayListStore,
      pool: () =>
        ({
          wantProfiles: (pks: string[]) => wanted.push(pks),
        }) as unknown as PoolLike,
      directProfileFetch: () => false,
      relays: () => [],
    });
    await control.ensure("a".repeat(64));
    await control.ensure("b".repeat(64));
    expect(wanted).toEqual([["a".repeat(64)], ["b".repeat(64)]]);
    expect(control.drainAwaiting(["a".repeat(64), "c".repeat(64)])).toEqual(["a".repeat(64)]);
    expect(control.drainAwaiting(["b".repeat(64)])).toEqual(["b".repeat(64)]);
    expect(control.drainAwaiting(["b".repeat(64)])).toEqual([]);
  });

  it("cancel drops awaiting pubkeys so a later settle records no miss", async () => {
    const control = new ProfileControl({
      profiles: {
        get: () => undefined,
        load: async () => undefined,
        missAt: async () => undefined,
      } as unknown as ProfileStore,
      relayLists: {} as RelayListStore,
      pool: () => ({ wantProfiles: () => {} }) as unknown as PoolLike,
      directProfileFetch: () => false,
      relays: () => [],
    });
    await control.ensure("a".repeat(64));
    control.cancel();
    expect(control.drainAwaiting(["a".repeat(64)])).toEqual([]);
  });

  it("does not revive awaiting when ensure resumes after cancel", async () => {
    const wanted: string[][] = [];
    const gate: { resolve: (v: undefined) => void } = { resolve: () => {} };
    const control = new ProfileControl({
      profiles: {
        get: () => undefined,
        load: () =>
          new Promise<undefined>((resolve) => {
            gate.resolve = resolve;
          }),
        missAt: async () => undefined,
      } as unknown as ProfileStore,
      relayLists: {} as RelayListStore,
      pool: () =>
        ({
          wantProfiles: (pks: string[]) => wanted.push(pks),
        }) as unknown as PoolLike,
      directProfileFetch: () => false,
      relays: () => [],
    });
    const ensuring = control.ensure("a".repeat(64));
    control.cancel();
    gate.resolve(undefined);
    await ensuring;
    expect(wanted).toEqual([]);
    expect(control.drainAwaiting(["a".repeat(64)])).toEqual([]);
  });
});
