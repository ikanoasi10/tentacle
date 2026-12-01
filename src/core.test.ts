import { describe, expect, it } from "vitest";
import { contentWarning, isNewerProfile, ProfileStore, type NostrEvent } from "./core";

function ev(tags: string[][]): NostrEvent {
  return { id: "x", pubkey: "y", created_at: 0, kind: 1, tags, content: "hi", sig: "z" };
}

describe("contentWarning (NIP-36)", () => {
  it("returns null when the tag is absent", () => {
    expect(contentWarning(ev([["t", "nostr"]]))).toBeNull();
  });

  it("returns the reason when present", () => {
    expect(contentWarning(ev([["content-warning", "nudity"]]))).toBe("nudity");
  });

  it("returns an empty string when the tag has no reason", () => {
    expect(contentWarning(ev([["content-warning"]]))).toBe("");
  });
});

describe("isNewerProfile (NIP-01 replaceable rule)", () => {
  it("accepts when nothing is stored", () => {
    expect(isNewerProfile({ created_at: 1, id: "b" }, undefined)).toBe(true);
  });

  it("accepts a strictly newer event and rejects an older one", () => {
    expect(isNewerProfile({ created_at: 2, id: "b" }, { createdAt: 1, eventId: "a" })).toBe(true);
    expect(isNewerProfile({ created_at: 1, id: "b" }, { createdAt: 2, eventId: "a" })).toBe(false);
  });

  it("breaks created_at ties by the lower event id", () => {
    expect(isNewerProfile({ created_at: 2, id: "a" }, { createdAt: 2, eventId: "b" })).toBe(true);
    expect(isNewerProfile({ created_at: 2, id: "b" }, { createdAt: 2, eventId: "a" })).toBe(false);
  });
});

function profEv(id: string, createdAt: number, name: string): NostrEvent {
  return {
    id,
    pubkey: "pk",
    created_at: createdAt,
    kind: 0,
    tags: [],
    content: JSON.stringify({ name }),
    sig: "s",
  };
}

describe("ProfileStore replaceable updates", () => {
  it("keeps the newest profile regardless of arrival order", () => {
    const store = new ProfileStore();
    store.put(profEv("b", 200, "new"));
    store.put(profEv("a", 100, "old"));
    expect(store.get("pk")?.name).toBe("new");
    store.put(profEv("c", 300, "newer"));
    expect(store.get("pk")?.name).toBe("newer");
  });
});
