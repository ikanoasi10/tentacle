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

import { npubEncode, nprofileEncode } from "nostr-tools/nip19";
import { parseMentions } from "./core";

const PK = "11".repeat(32);

describe("parseMentions", () => {
  it("turns a nostr:npub URI into a mention", () => {
    const segs = parseMentions(`hi nostr:${npubEncode(PK)} !`, []);
    expect(segs).toEqual([
      { type: "text", text: "hi " },
      { type: "mention", pubkey: PK },
      { type: "text", text: " !" },
    ]);
  });

  it("turns a bare npub into a mention", () => {
    const segs = parseMentions(`cc ${npubEncode(PK)}`, []);
    expect(segs[1]).toEqual({ type: "mention", pubkey: PK });
  });

  it("turns a nostr:nprofile URI into a mention of its pubkey", () => {
    const segs = parseMentions(`yo nostr:${nprofileEncode({ pubkey: PK, relays: [] })}`, []);
    expect(segs[1]).toEqual({ type: "mention", pubkey: PK });
  });

  it("resolves #[n] against the p tags", () => {
    const segs = parseMentions("hey #[0] !", [["p", PK]]);
    expect(segs).toEqual([
      { type: "text", text: "hey " },
      { type: "mention", pubkey: PK },
      { type: "text", text: " !" },
    ]);
  });

  it("leaves #[n] as text when the tag is not a p tag", () => {
    expect(parseMentions("hey #[0]", [["t", "nostr"]])).toEqual([
      { type: "text", text: "hey #[0]" },
    ]);
  });

  it("leaves a bad-checksum npub as text", () => {
    const bad = `${npubEncode(PK).slice(0, -1)}q`;
    expect(parseMentions(bad, [])).toEqual([{ type: "text", text: bad }]);
  });

  it("returns one text segment when nothing is mentioned", () => {
    expect(parseMentions("plain post", [])).toEqual([{ type: "text", text: "plain post" }]);
  });
});

import { readRelaysOf } from "./core";

describe("readRelaysOf (NIP-65)", () => {
  const ev10002 = (tags: string[][]): NostrEvent => ({ ...ev(tags), kind: 10002 });

  it("collects unmarked and read-marked r tags", () => {
    expect(
      readRelaysOf(
        ev10002([
          ["r", "wss://a.example.com"],
          ["r", "wss://b.example.com", "read"],
        ]),
      ),
    ).toEqual(["wss://a.example.com", "wss://b.example.com"]);
  });

  it("skips write-only relays and non-relay tags", () => {
    expect(
      readRelaysOf(
        ev10002([
          ["r", "wss://w.example.com", "write"],
          ["p", "11".repeat(32)],
        ]),
      ),
    ).toEqual([]);
  });

  it("dedupes and rejects non-websocket urls", () => {
    expect(
      readRelaysOf(
        ev10002([
          ["r", "wss://a.example.com"],
          ["r", "wss://a.example.com", "read"],
          ["r", "https://a.example.com"],
        ]),
      ),
    ).toEqual(["wss://a.example.com"]);
  });
});

describe("parseMentions inside URLs", () => {
  it("does not convert an npub that is part of a URL", () => {
    const url = `https://example.com/${npubEncode(PK)}`;
    expect(parseMentions(`see ${url} ok`, [])).toEqual([{ type: "text", text: `see ${url} ok` }]);
  });

  it("still converts a mention next to a URL", () => {
    const segs = parseMentions(`https://example.com/ and nostr:${npubEncode(PK)}`, []);
    expect(segs[1]).toEqual({ type: "mention", pubkey: PK });
  });
});
