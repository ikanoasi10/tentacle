import { beforeAll, describe, expect, it } from "vitest";
import type { PoolLike } from "../../core/pool";
import type { ProfileStore, RelayListStore } from "../../core/stores";
import { ProfileControl } from "./profiles";

beforeAll(() => {
  (globalThis as unknown as { window: unknown }).window = globalThis;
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
