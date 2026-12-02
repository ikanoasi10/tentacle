import { describe, expect, it } from "vitest";
import { ProfileStore, isNewerProfile } from "./stores";
import { contentWarning } from "./text";
import { type NostrEvent } from "./types";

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
import { parseMentions } from "./text";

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

import { readRelaysOf } from "./text";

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
  it("accepts ws:// relays as well as wss://", () => {
    expect(
      readRelaysOf(
        ev10002([
          ["r", "ws://a.example.com"],
          ["r", "ws://b.example.com", "read"],
        ]),
      ),
    ).toEqual(["ws://a.example.com", "ws://b.example.com"]);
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

import { holdMsForLength, readableLength, shortNpub } from "./text";

describe("readableLength", () => {
  it("counts plain text", () => {
    expect(readableLength("hello world", [], () => null)).toBe(11);
  });

  it("does not count URLs", () => {
    expect(readableLength("see https://example.com/some/path ok", [], () => null)).toBe(7);
  });

  it("counts a mention as its display label", () => {
    const content = `hi nostr:${npubEncode(PK)}`;
    expect(readableLength(content, [], () => "alice")).toBe(3 + "@alice".length);
    expect(readableLength(content, [], () => null)).toBe(3 + 1 + shortNpub(PK).length);
  });
});

describe("holdMsForLength", () => {
  it("clamps between 1.5s and 6s", () => {
    expect(holdMsForLength(0)).toBe(1500);
    expect(holdMsForLength(10)).toBe(1600);
    expect(holdMsForLength(100)).toBe(5200);
    expect(holdMsForLength(1000)).toBe(6000);
  });
});

import { normalizeRelayUrl } from "./text";

describe("normalizeRelayUrl", () => {
  it("adds wss:// and strips the trailing slash", () => {
    expect(normalizeRelayUrl("relay.example.com")).toBe("wss://relay.example.com");
    expect(normalizeRelayUrl("wss://relay.example.com/")).toBe("wss://relay.example.com");
  });

  it("lowercases scheme and host and drops default ports", () => {
    expect(normalizeRelayUrl("WSS://RELAY.EXAMPLE.COM/")).toBe("wss://relay.example.com");
    expect(normalizeRelayUrl("wss://relay.example.com:443/")).toBe("wss://relay.example.com");
    expect(normalizeRelayUrl("ws://relay.example.com:80")).toBe("ws://relay.example.com");
  });

  it("keeps non-default ports and paths", () => {
    expect(normalizeRelayUrl("wss://relay.example.com:8443/")).toBe("wss://relay.example.com:8443");
    expect(normalizeRelayUrl("wss://relay.example.com/nostr/")).toBe(
      "wss://relay.example.com/nostr",
    );
  });

  it("rejects non-relay urls", () => {
    expect(normalizeRelayUrl("https://example.com")).toBeNull();
    expect(normalizeRelayUrl("")).toBeNull();
  });
});

import { splitBodyText } from "./text";

describe("splitBodyText", () => {
  it("extracts an image url", () => {
    expect(splitBodyText("look https://x.example.com/a.jpg now")).toEqual([
      { type: "text", text: "look " },
      { type: "image", url: "https://x.example.com/a.jpg" },
      { type: "text", text: " now" },
    ]);
  });

  it("accepts a query string and leaves page urls as text", () => {
    expect(splitBodyText("https://x.example.com/a.png?w=100")).toEqual([
      { type: "image", url: "https://x.example.com/a.png?w=100" },
    ]);
    expect(splitBodyText("see https://example.com/page")).toEqual([
      { type: "text", text: "see https://example.com/page" },
    ]);
  });

  it("peels trailing punctuation off the image url", () => {
    expect(splitBodyText("見て https://x.example.com/a.jpg。")).toEqual([
      { type: "text", text: "見て " },
      { type: "image", url: "https://x.example.com/a.jpg" },
      { type: "text", text: "。" },
    ]);
  });
});

import { Aggregator } from "./aggregator";
import { closedAction, resubDelayMs } from "./pool";
import { type ShowItem } from "./types";

(globalThis as unknown as { window: unknown }).window = globalThis;

function noteEv(id: string): NostrEvent {
  return { id, pubkey: `pk-${id}`, created_at: 0, kind: 1, tags: [], content: "hi", sig: "s" };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Aggregator", () => {
  it("adds relays from copies that arrive while the item waits in the queue", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), "wss://r1.example.com");
    await sleep(40);
    agg.push(noteEv("a"), "wss://r2.example.com");
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems).toHaveLength(1);
    expect(shownItems[0].relays).toEqual(["wss://r1.example.com", "wss://r2.example.com"]);
  });

  it("routes copies to onExtraCopy once the item is on display", async () => {
    const agg = new Aggregator(10);
    const extra: [string, string][] = [];
    agg.onExtraCopy = (id, relay) => extra.push([id, relay]);
    agg.push(noteEv("b"), "wss://r1.example.com");
    await sleep(40);
    agg.push(noteEv("b"), "wss://r2.example.com");
    expect(extra).toEqual([["b", "wss://r2.example.com"]]);
  });

  it("does not resurrect items dropped from a full queue", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    for (let i = 0; i < 31; i++) agg.push(noteEv(`e${i}`), "wss://r1.example.com");
    await sleep(40);
    agg.push(noteEv("e0"), "wss://r2.example.com");
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems.map((i) => i.event.id)).not.toContain("e0");
    expect(shownItems).toHaveLength(30);
  });

  it("drops aggregating items on dropBacklog", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.push(noteEv("c"), "wss://r1.example.com");
    agg.dropBacklog();
    await sleep(40);
    expect(shownItems).toHaveLength(0);
    agg.push(noteEv("c"), "wss://r1.example.com");
    await sleep(40);
    expect(shownItems).toHaveLength(1);
  });

  it("drops queued items on dropBacklog", async () => {
    const agg = new Aggregator(10);
    const shownItems: ShowItem[] = [];
    agg.onShow = (item) => shownItems.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("d"), "wss://r1.example.com");
    await sleep(40);
    agg.dropBacklog();
    agg.canShow = () => true;
    agg.drain();
    expect(shownItems).toHaveLength(0);
  });

  it("keeps displayed items shown across dropBacklog", async () => {
    const agg = new Aggregator(10);
    const extra: [string, string][] = [];
    agg.onExtraCopy = (id, relay) => extra.push([id, relay]);
    agg.push(noteEv("e"), "wss://r1.example.com");
    await sleep(40);
    agg.dropBacklog();
    agg.push(noteEv("e"), "wss://r2.example.com");
    expect(extra).toEqual([["e", "wss://r2.example.com"]]);
  });
});

describe("closedAction", () => {
  it("waits for auth on auth-required", () => {
    expect(closedAction("auth-required: we can't serve you")).toBe("wait-auth");
  });
  it("resubscribes on rate-limited, error and unknown reasons", () => {
    expect(closedAction("rate-limited: slow down")).toBe("resubscribe");
    expect(closedAction("error: boom")).toBe("resubscribe");
    expect(closedAction("something else")).toBe("resubscribe");
    expect(closedAction("")).toBe("resubscribe");
  });
  it("ignores reasons a retry cannot fix", () => {
    expect(closedAction("duplicate: already subscribed")).toBe("ignore");
    expect(closedAction("blocked: not allowed")).toBe("ignore");
    expect(closedAction("restricted: paid only")).toBe("ignore");
    expect(closedAction("invalid: bad filter")).toBe("ignore");
  });
});

describe("resubDelayMs", () => {
  it("backs off exponentially up to the cap", () => {
    expect(resubDelayMs(1)).toBe(5000);
    expect(resubDelayMs(2)).toBe(10000);
    expect(resubDelayMs(3)).toBe(20000);
    expect(resubDelayMs(4)).toBe(40000);
    expect(resubDelayMs(10)).toBe(60000);
  });
});

import { writeRelaysOf } from "./text";

describe("writeRelaysOf (NIP-65)", () => {
  const ev10002 = (tags: string[][]): NostrEvent => ({ ...ev(tags), kind: 10002 });

  it("collects unmarked and write-marked r tags, skips read-only", () => {
    expect(
      writeRelaysOf(
        ev10002([
          ["r", "wss://a.example.com"],
          ["r", "wss://b.example.com", "write"],
          ["r", "wss://c.example.com", "read"],
        ]),
      ),
    ).toEqual(["wss://a.example.com", "wss://b.example.com"]);
  });

  it("trims whitespace and rejects non-websocket urls", () => {
    expect(
      writeRelaysOf(
        ev10002([
          ["r", " wss://a.example.com "],
          ["r", "https://a.example.com"],
        ]),
      ),
    ).toEqual(["wss://a.example.com"]);
    expect(readRelaysOf(ev10002([["r", " wss://a.example.com "]]))).toEqual([
      "wss://a.example.com",
    ]);
  });
  it("accepts ws:// relays as well as wss://", () => {
    expect(
      writeRelaysOf(
        ev10002([
          ["r", "ws://a.example.com"],
          ["r", "ws://b.example.com", "write"],
          ["r", "ws://c.example.com", "read"],
        ]),
      ),
    ).toEqual(["ws://a.example.com", "ws://b.example.com"]);
  });
});

describe("shortNpub", () => {
  it("shows the first 12 and last 4 characters of the npub", () => {
    const pk = "a".repeat(64);
    const npub = npubEncode(pk);
    expect(shortNpub(pk)).toBe(`${npub.slice(0, 12)}…${npub.slice(-4)}`);
  });

  it("falls back to the hex prefix for an invalid pubkey", () => {
    expect(shortNpub("not-hex")).toBe("not-hex…");
  });
});

describe("Aggregator removeRelay", () => {
  const A = "wss://r1.example.com";
  const B = "wss://r2.example.com";

  it("drops a pending post whose only relay is removed", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.push(noteEv("a"), A);
    agg.removeRelay(A);
    await sleep(70);
    expect(shown).toEqual([]);
  });

  it("keeps a pending post with the removed relay struck from its list", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.push(noteEv("a"), A);
    agg.push(noteEv("a"), B);
    agg.removeRelay(A);
    await sleep(70);
    expect(shown.map((i) => i.relays)).toEqual([[B]]);
  });

  it("drops a queued post whose only relay is removed", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), A);
    await sleep(70);
    agg.removeRelay(A);
    agg.canShow = () => true;
    agg.drain();
    expect(shown).toEqual([]);
  });

  it("keeps a queued post with the removed relay struck from its list", async () => {
    const agg = new Aggregator(30);
    const shown: ShowItem[] = [];
    agg.onShow = (item) => shown.push(item);
    agg.canShow = () => false;
    agg.push(noteEv("a"), A);
    agg.push(noteEv("a"), B);
    await sleep(70);
    agg.removeRelay(A);
    agg.canShow = () => true;
    agg.drain();
    expect(shown.map((i) => i.relays)).toEqual([[B]]);
  });
});
