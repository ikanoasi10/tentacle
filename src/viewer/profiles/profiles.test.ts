import { describe, expect, it } from "vitest";
import type { PoolLike } from "../../core/pool";
import type { ProfileStore, RelayListStore } from "../../core/stores";
import { ProfileControl } from "./profiles";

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
});
