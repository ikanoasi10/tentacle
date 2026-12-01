import { describe, expect, it } from "vitest";
import { ProfileStore, type NostrEvent } from "./core";

function profEv(pubkey: string, name: string): NostrEvent {
  return {
    id: `id-${pubkey}`,
    pubkey,
    created_at: 100,
    kind: 0,
    tags: [],
    content: JSON.stringify({ name }),
    sig: "s",
  };
}

describe("ProfileStore cache enumeration", () => {
  it("lists profile and miss pubkeys, and clears misses", async () => {
    const store = new ProfileStore();
    store.put(profEv("pk-a", "A"));
    await store.putMiss("pk-b");
    expect(await store.missAt("pk-b")).toBeDefined();
    const keys = await store.allPubkeys();
    expect(keys).toContain("pk-a");
    expect(keys).toContain("pk-b");
    await store.clearMisses(["pk-b"]);
    expect(await store.missAt("pk-b")).toBeUndefined();
  });
});
