import { describe, expect, it } from "vitest";
import { hex64 } from "../test-helpers";

import { neventEncode, noteEncode } from "nostr-tools/nip19";

import {
  contentWarning,
  expirationAt,
  hasQuoteTag,
  isExpiredAt,
  isHttpUrl,
  isImetaImage,
  normalizedRelayUrls,
  mediaUrlKey,
  parseImeta,
} from "./text";

import { type NostrEvent } from "../types";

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

describe("isExpiredAt (NIP-40)", () => {
  it("is false without an expiration tag and before the timestamp", () => {
    expect(isExpiredAt(ev([["t", "nostr"]]), 1000)).toBe(false);
    expect(isExpiredAt(ev([["expiration", "1001"]]), 1000)).toBe(false);
  });

  it("is true at and after the timestamp", () => {
    expect(isExpiredAt(ev([["expiration", "1000"]]), 1000)).toBe(true);
    expect(isExpiredAt(ev([["expiration", "999"]]), 1000)).toBe(true);
    expect(isExpiredAt(ev([["expiration", "0001000"]]), 1000)).toBe(true);
  });

  it("lets any elapsed expiration tag expire the event", () => {
    expect(
      isExpiredAt(
        ev([
          ["expiration", "2000"],
          ["expiration", "1000"],
        ]),
        1000,
      ),
    ).toBe(true);
    expect(
      isExpiredAt(
        ev([
          ["expiration", "2000"],
          ["expiration", "3000"],
        ]),
        1000,
      ),
    ).toBe(false);
  });

  it("ignores malformed expiration tags", () => {
    const malformed = [
      ["expiration"],
      ["expiration", ""],
      ["expiration", "soon"],
      ["expiration", "-1"],
      ["expiration", "+1"],
      ["expiration", "1.5"],
      ["expiration", "1e3"],
      ["expiration", " 1"],
      ["expiration", "1 "],
      ["expiration", "1x"],
      ["expiration", "x1"],
      ["Expiration", "1"],
      ["expiration ", "1"],
    ];
    malformed.forEach((tag) => expect(isExpiredAt(ev([tag]), 1000), tag.join(":")).toBe(false));
    expect(isExpiredAt(ev([["expiration", 1] as unknown as string[]]), 1000)).toBe(false);
    expect(isExpiredAt({ ...ev([]), tags: undefined as unknown as string[][] }, 1000)).toBe(false);
    expect(isExpiredAt(ev([null as unknown as string[]]), 1000)).toBe(false);
  });

  it("uses the earliest valid tag and ignores malformed tags beside it", () => {
    expect(
      expirationAt(
        ev([
          ["expiration", "soon"],
          ["expiration", "3000"],
          ["expiration", "2000"],
        ]),
      ),
    ).toBe(2000);
    expect(
      isExpiredAt(
        ev([
          ["expiration", "soon"],
          ["expiration", "1000"],
        ]),
        1000,
      ),
    ).toBe(true);
    expect(
      isExpiredAt(
        ev([
          ["expiration", "1000"],
          ["expiration", "2000"],
        ]),
        1000,
      ),
    ).toBe(true);
    expect(isExpiredAt(ev([["expiration", "1000", "extra"]]), 1000)).toBe(true);
    expect(expirationAt(ev([["expiration", "soon"]]))).toBeUndefined();
  });

  it("does not expire a far-future timestamp", () => {
    expect(isExpiredAt(ev([["expiration", "999999999999999999999"]]), 1000)).toBe(false);
  });
});

import { npubEncode, nprofileEncode } from "nostr-tools/nip19";
import { isPubkeyHex, parseMentions } from "./text";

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

  it("leaves #[n] as text when the p tag value is not a pubkey", () => {
    expect(parseMentions("hey #[0]", [["p", "admin"]])).toEqual([
      { type: "text", text: "hey #[0]" },
    ]);
    expect(parseMentions("hey #[0]", [["p", hex64("A")]])).toEqual([
      { type: "text", text: "hey #[0]" },
    ]);
    expect(parseMentions("hey #[0]", [["p", "1".repeat(63)]])).toEqual([
      { type: "text", text: "hey #[0]" },
    ]);
    expect(parseMentions("hey #[0]", [["p", "1".repeat(65)]])).toEqual([
      { type: "text", text: "hey #[0]" },
    ]);
    expect(parseMentions("hey #[0]", [["p", `zz${PK}`]])).toEqual([
      { type: "text", text: "hey #[0]" },
    ]);
  });

  it("leaves #[n] as text when the tag is not a p tag even with a pubkey value", () => {
    expect(parseMentions("hey #[0]", [["e", PK]])).toEqual([{ type: "text", text: "hey #[0]" }]);
  });

  it("leaves an out-of-range #[n] as text", () => {
    expect(parseMentions("hey #[5]", [["p", PK]])).toEqual([{ type: "text", text: "hey #[5]" }]);
  });

  it("leaves a bad-checksum npub as text", () => {
    const bad = `${npubEncode(PK).slice(0, -1)}q`;
    expect(parseMentions(bad, [])).toEqual([{ type: "text", text: bad }]);
  });

  it("returns one text segment when nothing is mentioned", () => {
    expect(parseMentions("plain post", [])).toEqual([{ type: "text", text: "plain post" }]);
  });
});

describe("isPubkeyHex", () => {
  it("accepts only 64-char lowercase hex strings", () => {
    expect(isPubkeyHex(PK)).toBe(true);
    expect(isPubkeyHex(undefined)).toBe(false);
    expect(isPubkeyHex(42)).toBe(false);
    expect(isPubkeyHex({ toString: () => PK })).toBe(false);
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

  it("counts a URL as its shortened display text", () => {
    expect(readableLength("see https://example.com/some/path ok", [], () => null)).toBe(
      "see example.com/some/path ok".length,
    );
  });

  it("counts a long URL as the capped display text, not the full URL", () => {
    const url = `https://example.com/${"a".repeat(100)}`;
    expect(readableLength(url, [], () => null)).toBe(32);
    expect(readableLength(`x ${url} y`, [], () => null)).toBe(36);
  });

  it("counts a surrogate pair at the cap as one character", () => {
    expect(readableLength(`https://example.com/${"a".repeat(18)}😀bbbb`, [], () => null)).toBe(32);
  });

  it("does not count an image URL shown as an image", () => {
    expect(readableLength("look https://x.example.com/a.jpg now", [], () => null)).toBe(
      "look  now".length,
    );
  });

  it("does not count an imeta image URL without an image extension", () => {
    const tags = [["imeta", "url https://example.com/blob", "m image/png"]];
    expect(readableLength("look https://example.com/blob now", tags, () => null)).toBe(
      "look  now".length,
    );
  });

  it("counts an imeta video URL as its shortened display text", () => {
    const tags = [["imeta", "url https://example.com/a.png", "m video/mp4"]];
    expect(readableLength("look https://example.com/a.png now", tags, () => null)).toBe(
      "look example.com/a.png now".length,
    );
  });

  it("does not count a fragment image URL shown as an image", () => {
    expect(readableLength("look https://example.com/a.png#part now", [], () => null)).toBe(
      "look  now".length,
    );
  });

  it("counts a mention as its display label", () => {
    const content = `hi nostr:${npubEncode(PK)}`;
    expect(readableLength(content, [], () => "alice")).toBe(3 + "@alice".length);
    expect(readableLength(content, [], () => null)).toBe(3 + 1 + shortNpub(PK).length);
  });
});

describe("holdMsForLength", () => {
  it("clamps between 3s and 6s", () => {
    expect(holdMsForLength(0)).toBe(3000);
    expect(holdMsForLength(10)).toBe(3000);
    expect(holdMsForLength(100)).toBe(5200);
    expect(holdMsForLength(1000)).toBe(6000);
  });
});

import { isLocalRelayUrl, normalizeRelayUrl } from "./text";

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
    expect(normalizeRelayUrl("wss://a.example.com,wss://b.example.com")).toBeNull();
    expect(normalizeRelayUrl("wss://relay.example.com/?a=1,2")).toBe(
      "wss://relay.example.com?a=1,2",
    );
  });
});

describe("isLocalRelayUrl", () => {
  it("treats loopback, private, link-local and .local hosts as local", () => {
    const local = [
      "ws://localhost:7777",
      "wss://relay.localhost",
      "wss://localhost.",
      "wss://relay.local",
      "wss://relay.local.",
      "wss://local",
      "ws://nas:7777",
      "wss://notlocalhost",
      "wss://notlocal",
      "wss://router.home.arpa",
      "wss://home.arpa",
      "wss://relay.internal",
      "wss://internal",
      "ws://localhost.localdomain:7777",
      "ws://localhost..",
      "wss://relay.local..",
      "ws://127.0.0.1:7777",
      "ws://127.255.255.255",
      "ws://0.0.0.0:7777",
      "ws://0.255.255.255",
      "ws://10.0.0.1",
      "ws://10.255.255.255",
      "ws://100.64.0.0",
      "ws://100.127.255.255",
      "ws://169.254.1.1",
      "ws://169.254.128.1",
      "ws://172.16.0.1",
      "ws://172.31.255.255",
      "ws://192.168.1.1",
      "ws://192.168.128.1",
      "ws://224.0.0.1",
      "ws://239.255.255.255",
      "ws://240.0.0.0",
      "ws://255.255.255.255",
      "127.0.0.1:7777",
      "ws://[::1]:7777",
      "ws://[::]",
      "ws://[::7f00:1]",
      "ws://[::ffff:127.0.0.1]",
      "ws://[::ffff:0a00:1]",
      "ws://[fc00::1]",
      "ws://[fdff::1]",
      "ws://[fe80::1]",
      "ws://[febf::1]",
      "ws://[fec0::1]",
      "ws://[feff::1]",
      "ws://[ff02::1]",
      "ws://[ff80::1]",
      "ws://[fd12:3456:789a:bcde:f012:3456:789a:bcde]",
      "ws://2130706433",
      "ws://0x7f000001",
      "ws://127.1",
      "ws://LOCALHOST",
      "ws://Relay.LOCAL",
      "ws://[0:0:0:0:0:ffff:127.0.0.1]",
    ];
    local.forEach((url) => expect(isLocalRelayUrl(url), url).toBe(true));
  });

  it("treats public hosts as not local", () => {
    const publicUrls = [
      "wss://relay.example.com",
      "wss://notlocalhost.example.com",
      "wss://relay.local.example.com",
      "wss://127.0.0.1.example.com",
      "wss://relay.home.arpa.example.com",
      "wss://relay.internal.example.com",
      "wss://fc00.example.com",
      "wss://fd00.example.com",
      "wss://fe80.example.com",
      "wss://fec0.example.com",
      "wss://ff02.example.com",
      "wss://0.example.com",
      "wss://00.example.com",
      "ws://1.0.0.0",
      "ws://9.255.255.255",
      "ws://11.0.0.0",
      "ws://100.63.255.255",
      "ws://100.128.0.0",
      "ws://126.255.255.255",
      "ws://128.0.0.0",
      "ws://169.253.255.255",
      "ws://169.255.0.0",
      "ws://172.15.255.255",
      "ws://172.32.0.0",
      "ws://192.167.255.255",
      "ws://192.169.0.0",
      "ws://223.255.255.255",
      "ws://[::808:808]",
      "ws://[::ffff:808:808]",
      "ws://[::fffe:7f00:1]",
      "ws://[1::ffff:7f00:1]",
      "ws://[::ffff:808:7f00]",
      "ws://[0:0:0:0:1:ffff:7f00:1]",
      "ws://[fbff::1]",
      "ws://[fe00::1]",
      "ws://[fe7f::1]",
      "ws://[2001:4860:4860::8888]",
      "ws://[2001:4860:4860:1111:2222:3333:4444:8888]",
      "https://127.0.0.1",
      "not a url",
      "",
    ];
    publicUrls.forEach((url) => expect(isLocalRelayUrl(url), url).toBe(false));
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
      { type: "text", text: "see example.com/page" },
    ]);
  });

  it("shows an imeta image URL without an image extension as an image", () => {
    const imeta = parseImeta([["imeta", "url https://example.com/blob", "m image/png"]]);
    expect(splitBodyText("look https://example.com/blob now", imeta)).toEqual([
      { type: "text", text: "look " },
      { type: "image", url: "https://example.com/blob" },
      { type: "text", text: " now" },
    ]);
  });

  it("keeps an imeta video URL as text even with an image extension", () => {
    const imeta = parseImeta([["imeta", "url https://example.com/a.png", "m video/mp4"]]);
    expect(splitBodyText("look https://example.com/a.png now", imeta)).toEqual([
      { type: "text", text: "look example.com/a.png now" },
    ]);
  });

  it("shows a fragment image URL as an image without imeta", () => {
    expect(splitBodyText("look https://example.com/a.png#part now")).toEqual([
      { type: "text", text: "look " },
      { type: "image", url: "https://example.com/a.png#part" },
      { type: "text", text: " now" },
    ]);
  });

  it("matches imeta by canonical URL, ignoring host case and fragment", () => {
    const imeta = parseImeta([["imeta", "url https://example.com/blob", "m image/png"]]);
    expect(splitBodyText("look https://EXAMPLE.com/blob#part now", imeta)).toEqual([
      { type: "text", text: "look " },
      { type: "image", url: "https://EXAMPLE.com/blob#part" },
      { type: "text", text: " now" },
    ]);
  });

  it("does not match imeta across a different query", () => {
    const imeta = parseImeta([["imeta", "url https://example.com/a.png", "m video/mp4"]]);
    expect(splitBodyText("look https://example.com/a.png?w=100 now", imeta)).toEqual([
      { type: "text", text: "look " },
      { type: "image", url: "https://example.com/a.png?w=100" },
      { type: "text", text: " now" },
    ]);
  });

  it("keeps an svg imeta URL as text through the parser", () => {
    const imeta = parseImeta([["imeta", "url https://example.com/a.png", "m image/svg+xml"]]);
    expect(splitBodyText("look https://example.com/a.png now", imeta)).toEqual([
      { type: "text", text: "look example.com/a.png now" },
    ]);
  });

  it("shows an image URL with an empty fragment as an image", () => {
    expect(splitBodyText("look https://example.com/a.png# now")).toEqual([
      { type: "text", text: "look " },
      { type: "image", url: "https://example.com/a.png#" },
      { type: "text", text: " now" },
    ]);
  });

  it("keeps a digit-led video mime URL as text", () => {
    const imeta = parseImeta([["imeta", "url https://example.com/a.png", "m video/3gpp"]]);
    expect(splitBodyText("look https://example.com/a.png now", imeta)).toEqual([
      { type: "text", text: "look example.com/a.png now" },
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

import { shortenUrlForDisplay } from "./text";

describe("shortenUrlForDisplay", () => {
  it("drops the scheme and a lone root slash, keeping path, query and hash", () => {
    expect(shortenUrlForDisplay("https://example.com/")).toBe("example.com");
    expect(shortenUrlForDisplay("http://example.com/page?x=1#top")).toBe(
      "example.com/page?x=1#top",
    );
    expect(shortenUrlForDisplay("https://example.com/?x=1")).toBe("example.com/?x=1");
  });

  it("lowercases the host, drops credentials, and keeps the port as written", () => {
    expect(shortenUrlForDisplay("https://user:pass@EXAMPLE.com:8443/Page")).toBe(
      "example.com:8443/Page",
    );
  });

  it("cuts domain plus path at the display cap with an ellipsis", () => {
    const shown = shortenUrlForDisplay(`https://example.com/${"a".repeat(100)}`);
    expect([...shown]).toHaveLength(32);
    expect(shown.endsWith("…")).toBe(true);
    expect(shown.startsWith("example.com/")).toBe(true);
  });

  it("keeps a display text exactly at the cap and cuts one character over", () => {
    const atCap = `example.com/${"a".repeat(20)}`;
    expect([...atCap]).toHaveLength(32);
    expect(shortenUrlForDisplay(`https://${atCap}`)).toBe(atCap);
    expect(shortenUrlForDisplay(`https://${atCap}a`)).toBe(`${atCap.slice(0, 31)}…`);
  });

  it("does not split a surrogate pair at the cap", () => {
    const shown = shortenUrlForDisplay(`https://example.com/${"a".repeat(18)}😀bbbb`);
    expect(shown).toBe(`example.com/${"a".repeat(18)}😀…`);
    expect([...shown]).toHaveLength(32);
  });

  it("handles a bare host, query-only and hash-only tails, and an uppercase scheme", () => {
    expect(shortenUrlForDisplay("https://example.com")).toBe("example.com");
    expect(shortenUrlForDisplay("https://example.com?x=1")).toBe("example.com?x=1");
    expect(shortenUrlForDisplay("https://example.com#top")).toBe("example.com#top");
    expect(shortenUrlForDisplay("HTTPS://EXAMPLE.COM/Page")).toBe("example.com/Page");
  });

  it("drops credentials even when the host is missing or malformed", () => {
    expect(shortenUrlForDisplay("https:///path")).toBe("…/path");
    expect(shortenUrlForDisplay("https://user:pass@/path")).toBe("…/path");
    expect(shortenUrlForDisplay("https://user:pass@")).toBe("…");
    expect(shortenUrlForDisplay("https://user:pass\\@example.com/path")).toBe(
      "…\\@example.com/path",
    );
    expect([...shortenUrlForDisplay(`https:///${"a".repeat(100)}`)]).toHaveLength(32);
  });

  it("keeps the whole host even when it alone passes the cap", () => {
    expect(shortenUrlForDisplay("https://github.com.secure-login-verify.example.com/login")).toBe(
      "github.com.secure-login-verify.example.com…",
    );
    expect(shortenUrlForDisplay(`https://${"a".repeat(40)}.example.com`)).toBe(
      `${"a".repeat(40)}.example.com`,
    );
  });

  it("keeps an IPv6 host with or without a port, and rejects a bracketed non-host", () => {
    expect(shortenUrlForDisplay("https://[2001:DB8::1]/Path")).toBe("[2001:db8::1]/Path");
    expect(shortenUrlForDisplay("https://[2001:DB8::1]:8443/Path")).toBe("[2001:db8::1]:8443/Path");
    expect(shortenUrlForDisplay("https://[user:pass\\@example.com/path")).toBe(
      "…\\@example.com/path",
    );
    expect(shortenUrlForDisplay("https://:8443/path")).toBe("…/path");
    expect(shortenUrlForDisplay("https://[::1]abc/path")).toBe("…/path");
    expect(shortenUrlForDisplay("https://x[::1]/path")).toBe("…/path");
    expect(shortenUrlForDisplay("https://user:pass:123\\@example.com/")).toBe("…\\@example.com/");
  });

  it("rejects a host longer than a DNS name", () => {
    expect(shortenUrlForDisplay(`https://${"a".repeat(300)}.example.com/x`)).toBe("…/x");
    const atCap = `${"a".repeat(241)}.example.com`;
    expect([...atCap]).toHaveLength(253);
    expect(shortenUrlForDisplay(`https://${atCap}/x`)).toBe(`${atCap}…`);
    expect(shortenUrlForDisplay(`https://a${atCap}/x`)).toBe("…/x");
  });

  it("rejects a non-numeric port on either side of the digits", () => {
    expect(shortenUrlForDisplay("https://example.com:80abc/path")).toBe("…/path");
    expect(shortenUrlForDisplay("https://example.com:abc80/path")).toBe("…/path");
    expect(shortenUrlForDisplay("https://user:pass1\\@example.com/")).toBe("…\\@example.com/");
    expect(shortenUrlForDisplay("https://user:1pass\\@example.com/")).toBe("…\\@example.com/");
  });

  it("does not let query, hash or backslash tails impersonate the host", () => {
    expect(shortenUrlForDisplay("https://example.com?next=@evil.example")).toBe(
      "example.com?next=@evil.example",
    );
    expect(shortenUrlForDisplay("https://example.com#@evil.example")).toBe(
      "example.com#@evil.example",
    );
    expect(shortenUrlForDisplay("https://EXAMPLE.com\\@evil.example/Page")).toBe(
      "example.com\\@evil.example/Page",
    );
    expect(shortenUrlForDisplay("https://example.com/@Alice")).toBe("example.com/@Alice");
    expect(shortenUrlForDisplay("https://a@b@example.com/")).toBe("example.com");
  });

  it("cuts on a grapheme boundary", () => {
    const shown = shortenUrlForDisplay(`https://example.com/${"👨‍👩‍👧‍👦".repeat(30)}`);
    expect(shown).toBe(`example.com/${"👨‍👩‍👧‍👦".repeat(19)}…`);
    const flag = shortenUrlForDisplay(`https://example.com/${"🇯🇵".repeat(30)}`);
    expect(flag).toBe(`example.com/${"🇯🇵".repeat(19)}…`);
  });

  it("keeps a non-ASCII path as written", () => {
    expect(shortenUrlForDisplay("https://example.com/パス")).toBe("example.com/パス");
  });

  it("shortens an uppercase-scheme URL through the body path", () => {
    const url = `HTTPS://user:pass@EXAMPLE.COM/${"a".repeat(100)}`;
    expect(splitBodyText(`see ${url} ok`)).toEqual([
      { type: "text", text: `see example.com/${"a".repeat(19)}… ok` },
    ]);
    expect(readableLength(`see ${url} ok`, [], () => null)).toBe(39);
    expect(splitBodyText("HTTPS://x.example.com/a.jpg")).toEqual([
      { type: "image", url: "HTTPS://x.example.com/a.jpg" },
    ]);
  });

  it("does not swallow the sentence after a URL", () => {
    const long = `https://example.com/${"a".repeat(100)}`;
    const shown = `example.com/${"a".repeat(19)}…`;
    expect(splitBodyText(`見て ${long}。次の文です`)).toEqual([
      { type: "text", text: `見て ${shown}。次の文です` },
    ]);
    expect(splitBodyText(`見て ${long}！すごい`)).toEqual([
      { type: "text", text: `見て ${shown}！すごい` },
    ]);
    expect(splitBodyText(`"${long}" ok`)).toEqual([{ type: "text", text: `"${shown}" ok` }]);
    expect(splitBodyText(`（${long}）次`)).toEqual([{ type: "text", text: `（${shown}）次` }]);
    expect(splitBodyText("https://x.example.com/a.jpg?w=100。次の文")).toEqual([
      { type: "image", url: "https://x.example.com/a.jpg?w=100" },
      { type: "text", text: "。次の文" },
    ]);
  });

  it("does not swallow text after any sentence delimiter", () => {
    const long = `https://example.com/${"a".repeat(100)}`;
    const shown = `example.com/${"a".repeat(19)}…`;
    for (const ch of [
      "、",
      "？",
      "：",
      "；",
      "・",
      "…",
      "〜",
      "｜",
      "「",
      "」",
      "『",
      "』",
      "【",
      "】",
      '"',
      "<",
      ">",
      "`",
    ]) {
      expect(splitBodyText(`${long}${ch}次の文`)).toEqual([
        { type: "text", text: `${shown}${ch}次の文` },
      ]);
    }
  });

  it("keeps a run of trailing punctuation outside a shortened URL and an image", () => {
    const long = `https://example.com/${"a".repeat(100)}`;
    expect(splitBodyText(`${long})) next`)).toEqual([
      { type: "text", text: `example.com/${"a".repeat(19)}…)) next` },
    ]);
    expect(splitBodyText("(https://x.example.com/a.jpg))")).toEqual([
      { type: "text", text: "(" },
      { type: "image", url: "https://x.example.com/a.jpg" },
      { type: "text", text: "))" },
    ]);
    expect(splitBodyText("https://example.com/don't.jpg")).toEqual([
      { type: "image", url: "https://example.com/don't.jpg" },
    ]);
  });

  it("keeps every trailing punctuation mark outside a shortened URL", () => {
    const long = `https://example.com/${"a".repeat(100)}`;
    const shown = `example.com/${"a".repeat(19)}…`;
    for (const punct of [")", "]", "」", "』", "、", "。", ",", ".", "!", "?", ";", ":", "'"]) {
      expect(splitBodyText(`${long}${punct} next`)).toEqual([
        { type: "text", text: `${shown}${punct} next` },
      ]);
    }
  });

  it("shortens URLs in body text and keeps trailing punctuation outside", () => {
    expect(
      splitBodyText(`見て https://example.com/${"a".repeat(100)}。 次 https://example.com/page)`),
    ).toEqual([
      {
        type: "text",
        text: `見て ${shortenUrlForDisplay(`https://example.com/${"a".repeat(100)}`)}。 次 example.com/page)`,
      },
    ]);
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

  it("ignores non-r tags and r tags without a url", () => {
    expect(
      writeRelaysOf(
        ev10002([
          ["p", "wss://p.example.com"],
          ["r"],
          ["x", "wss://x.example.com"],
          ["r", "wss://w.example.com", "write"],
        ]),
      ),
    ).toEqual(["wss://w.example.com"]);
  });
});

describe("shortNpub", () => {
  it("shows the first 12 and last 4 characters of the npub", () => {
    const pk = hex64("a");
    const npub = npubEncode(pk);
    expect(shortNpub(pk)).toBe(`${npub.slice(0, 12)}…${npub.slice(-4)}`);
  });

  it("falls back to the hex prefix for an invalid pubkey", () => {
    expect(shortNpub("not-hex")).toBe("not-hex…");
  });
});

import { followeesOf } from "./text";

describe("followeesOf (NIP-02)", () => {
  const ev3 = (tags: string[][]): NostrEvent => ({ ...ev(tags), kind: 3 });
  const A = hex64("a");
  const B = hex64("b");

  it("collects p tags in order, deduped", () => {
    expect(
      followeesOf(
        ev3([
          ["p", A, "wss://r.example.com", "alice"],
          ["p", B],
          ["p", A],
        ]),
      ),
    ).toEqual([A, B]);
  });

  it("rejects p tags that are not exactly 64 hex chars", () => {
    expect(
      followeesOf(
        ev3([
          ["p", `z${A}`],
          ["p", `${A}z`],
          ["p", A.slice(1)],
          ["p", B],
        ]),
      ),
    ).toEqual([B]);
  });

  it("skips non-p tags and malformed pubkeys", () => {
    expect(
      followeesOf(
        ev3([
          ["e", A],
          ["p", "not-a-pubkey"],
          ["p", ""],
          ["p", B],
        ]),
      ),
    ).toEqual([B]);
  });

  it("returns an empty list when there are no p tags", () => {
    expect(followeesOf(ev3([]))).toEqual([]);
  });
});

import { emojiUrls } from "./text";

describe("custom emoji (NIP-30)", () => {
  const tags = [["emoji", "yabu", "https://example.com/yabu.png"]];

  it("turns a tagged shortcode into an emoji segment", () => {
    expect(parseMentions("hi :yabu: !", tags)).toEqual([
      { type: "text", text: "hi " },
      { type: "emoji", shortcode: "yabu", url: "https://example.com/yabu.png" },
      { type: "text", text: " !" },
    ]);
  });

  it("skips a mention overlapping an earlier emoji segment", () => {
    const code = npubEncode(hex64("a"));
    const segs = parseMentions(`:${code}:`, [["emoji", code, "https://example.com/n.png"]]);
    expect(segs).toEqual([{ type: "emoji", shortcode: code, url: "https://example.com/n.png" }]);
  });

  it("leaves an untagged shortcode as text", () => {
    expect(parseMentions("hi :yabu: !", [])).toEqual([{ type: "text", text: "hi :yabu: !" }]);
  });

  it("leaves a shortcode for a different tag as text", () => {
    expect(parseMentions("hi :other: !", tags)).toEqual([{ type: "text", text: "hi :other: !" }]);
  });

  it("does not tokenize a time like 12:30:45", () => {
    expect(parseMentions("at 12:30:45 ok", tags)).toEqual([
      { type: "text", text: "at 12:30:45 ok" },
    ]);
  });

  it("does not tokenize a shortcode inside a URL", () => {
    const content = "see https://example.com/:yabu:/x";
    expect(parseMentions(content, tags)).toEqual([{ type: "text", text: content }]);
  });

  it("counts an emoji as one character of readable length", () => {
    expect(readableLength("a :yabu: b", tags, () => null)).toBe(5);
    expect(readableLength("a :yabu: b", [], () => null)).toBe(10);
  });

  it("collects only emoji tags with an http(s) url", () => {
    const map = emojiUrls([
      ["emoji", "ok", "https://example.com/ok.png"],
      ["emoji", "no-scheme", "example.com/x.png"],
      ["emoji", "missing"],
      ["t", "yabu"],
    ]);
    expect([...map.entries()]).toEqual([["ok", "https://example.com/ok.png"]]);
  });

  it("converts a shortcode directly before a URL", () => {
    expect(parseMentions(":yabu:https://example.com/x", tags)).toEqual([
      { type: "emoji", shortcode: "yabu", url: "https://example.com/yabu.png" },
      { type: "text", text: "https://example.com/x" },
    ]);
  });

  it("ignores non-emoji tags even when they carry a url", () => {
    const map = emojiUrls([
      ["r", "yabu", "https://example.com/yabu.png"],
      ["p", "yabu", "https://example.com/p.png"],
    ]);
    expect(map.size).toBe(0);
  });

  it("collects an http url, not only https", () => {
    const map = emojiUrls([["emoji", "plain", "http://example.com/p.png"]]);
    expect(map.get("plain")).toBe("http://example.com/p.png");
  });

  it("keeps the first url when a shortcode repeats", () => {
    const map = emojiUrls([
      ["emoji", "yabu", "https://example.com/first.png"],
      ["emoji", "yabu", "https://example.com/second.png"],
    ]);
    expect(map.get("yabu")).toBe("https://example.com/first.png");
  });
});

describe("parseImeta (NIP-92)", () => {
  it("reads url, dim, alt and fallbacks", () => {
    const map = parseImeta([
      [
        "imeta",
        "url https://example.com/a.png",
        "m image/png",
        "dim 400x300",
        "alt a cat",
        "fallback https://example.com/b.png",
        "fallback https://example.com/c.png",
      ],
    ]);
    expect(map.get("https://example.com/a.png")).toEqual({
      mime: "image/png",
      width: 400,
      height: 300,
      alt: "a cat",
      fallbacks: ["https://example.com/b.png", "https://example.com/c.png"],
    });
  });

  it("ignores a tag without a usable url", () => {
    expect(parseImeta([["imeta", "dim 400x300"]]).size).toBe(0);
    expect(parseImeta([["imeta", "url ftp://example.com/a.png"]]).size).toBe(0);
  });

  it("ignores a malformed dim", () => {
    for (const dim of ["400", "axb", "0x10", "-3x10", "400x0", "400x300x"]) {
      const map = parseImeta([["imeta", "url https://example.com/a.png", `dim ${dim}`]]);
      expect(map.get("https://example.com/a.png")).toEqual({ fallbacks: [] });
    }
  });

  it("keeps the first tag for a url", () => {
    const map = parseImeta([
      ["imeta", "url https://example.com/a.png", "dim 100x100"],
      ["imeta", "url https://example.com/a.png", "dim 200x200"],
    ]);
    expect(map.get("https://example.com/a.png")?.width).toBe(100);
  });

  it("ignores non-http(s) fallbacks and unrelated tags", () => {
    const map = parseImeta([
      ["t", "nostr"],
      ["imeta", "url https://example.com/a.png", "fallback ftp://example.com/b.png"],
    ]);
    expect(map.size).toBe(1);
    expect(map.get("https://example.com/a.png")).toEqual({ fallbacks: [] });
  });

  it("does not read imeta fields out of other tags", () => {
    const map = parseImeta([
      ["r", "url https://example.com/a.png"],
      ["imeta", "url https://example.com/b.png"],
    ]);
    expect([...map.keys()]).toEqual(["https://example.com/b.png"]);
  });

  it("trims field values and drops empty ones", () => {
    const map = parseImeta([
      ["imeta", "url https://example.com/a.png", "alt  a cat ", "dim  400x300"],
    ]);
    expect(map.get("https://example.com/a.png")).toEqual({
      width: 400,
      height: 300,
      alt: "a cat",
      fallbacks: [],
    });
    const empty = parseImeta([["imeta", "url https://example.com/a.png", "alt "]]);
    expect(empty.get("https://example.com/a.png")).toEqual({ fallbacks: [] });
  });

  it("normalizes the mime type and lets the last valid one win", () => {
    const map = parseImeta([
      ["imeta", "url https://example.com/blob", "m VIDEO/MP4", "m Image/PNG; charset=binary"],
    ]);
    expect(map.get("https://example.com/blob")?.mime).toBe("image/png");
  });

  it("trims before mime parameters and keeps a valid mime after a malformed one", () => {
    const map = parseImeta([
      ["imeta", "url https://example.com/blob", "m image/png ; charset=binary", "m bogus"],
    ]);
    expect(map.get("https://example.com/blob")?.mime).toBe("image/png");
  });

  it("keeps mime types with token punctuation", () => {
    const map = parseImeta([
      ["imeta", "url https://example.com/blob", "m image/vnd.example-test+png_!#$&^x"],
    ]);
    expect(map.get("https://example.com/blob")?.mime).toBe("image/vnd.example-test+png_!#$&^x");
  });

  it("accepts an uppercase scheme and canonicalizes the key", () => {
    const map = parseImeta([
      [
        "imeta",
        "url HTTPS://EXAMPLE.com:443/blob#part",
        "m image/png",
        "fallback HTTPS://example.com/fallback.png",
      ],
    ]);
    expect([...map.keys()]).toEqual(["https://example.com/blob"]);
    expect(map.get("https://example.com/blob")?.fallbacks).toEqual([
      "HTTPS://example.com/fallback.png",
    ]);
  });

  it("keys imeta by canonical URL and keeps the first canonical duplicate", () => {
    const map = parseImeta([
      ["imeta", "url https://EXAMPLE.com:443/blob#part", "m video/mp4"],
      ["imeta", "url https://example.com/blob", "m image/png"],
    ]);
    expect([...map.keys()]).toEqual(["https://example.com/blob"]);
    expect(map.get("https://example.com/blob")?.mime).toBe("video/mp4");
  });

  it("ignores a malformed mime type", () => {
    for (const mime of [
      "image",
      "image/",
      "/png",
      "image / png",
      "image/png/extra",
      "image/-png",
    ]) {
      const map = parseImeta([["imeta", "url https://example.com/a.png", `m ${mime}`]]);
      expect(map.get("https://example.com/a.png")).toEqual({ fallbacks: [] });
    }
  });

  it("does not let a spaceless field shadow the url", () => {
    const map = parseImeta([["imeta", "url https://example.com/a.png", "urlx"]]);
    expect(map.get("https://example.com/a.png")).toEqual({ fallbacks: [] });
  });
});

describe("quotes", () => {
  const note = noteEncode(hex64("a"));
  const nevent = neventEncode({ id: hex64("b") });

  it("turns a nostr:note URI into a quote segment and strips it from the text", () => {
    const segs = parseMentions(`look nostr:${note} this`, []);
    expect(segs.map((x) => x.type)).toEqual(["text", "quote", "text"]);
    expect(segs[0]).toEqual({ type: "text", text: "look " });
    expect(segs[2]).toEqual({ type: "text", text: " this" });
  });

  it("does not convert a note URI that is part of a URL", () => {
    const url = `https://example.com/${note}`;
    expect(parseMentions(`see ${url} ok`, [])).toEqual([{ type: "text", text: `see ${url} ok` }]);
  });

  it("detects nevent URIs and bare note URIs", () => {
    expect(parseMentions(`x nostr:${nevent}`, []).some((x) => x.type === "quote")).toBe(true);
    expect(parseMentions(`x ${note}`, []).some((x) => x.type === "quote")).toBe(true);
  });

  it("leaves a bech32-looking string with a bad checksum as text", () => {
    const bad = note.slice(0, -1) + (note.endsWith("q") ? "p" : "q");
    expect(parseMentions(`x nostr:${bad}`, []).some((x) => x.type === "quote")).toBe(false);
  });

  it("does not count quote URIs toward the readable length", () => {
    expect(readableLength(`look nostr:${note} this`, [], () => null)).toBe(
      readableLength("look  this", [], () => null),
    );
  });

  it("detects q tags only when they carry an event id", () => {
    expect(hasQuoteTag([["q", "abc"]])).toBe(true);
    expect(hasQuoteTag([["q"]])).toBe(false);
    expect(hasQuoteTag([["e", "abc"]])).toBe(false);
    expect(hasQuoteTag([])).toBe(false);
  });
});

import { sanitizeName } from "./text";

describe("sanitizeName", () => {
  it("strips C0, DEL and C1 control characters", () => {
    expect(sanitizeName("a\nb\tc\u0000d")).toBe("abcd");
    expect(sanitizeName("a\u007Fb\u0085c")).toBe("abc");
  });

  it("strips bidi controls and line separators", () => {
    expect(sanitizeName("a\u202Eb\u2066c\u200Ed")).toBe("abcd");
    expect(sanitizeName("a\u2028b\u2029c")).toBe("abc");
  });

  it("strips zero-width space and BOM", () => {
    expect(sanitizeName("a\u200Bb\uFEFFc")).toBe("abc");
  });

  it("keeps ZWJ emoji sequences and ZWNJ text intact", () => {
    expect(sanitizeName("\u{1F468}\u200D\u{1F469}\u200D\u{1F467}")).toBe(
      "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}",
    );
    expect(sanitizeName("\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645")).toBe(
      "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645",
    );
  });

  it("keeps ordinary names untouched", () => {
    expect(sanitizeName("name with spaces")).toBe("name with spaces");
  });

  it("returns undefined for missing or fully stripped names", () => {
    expect(sanitizeName(undefined)).toBeUndefined();
    expect(sanitizeName("")).toBeUndefined();
    expect(sanitizeName("\n\u202E")).toBeUndefined();
  });
});
import { pubkeyFromBech32 } from "./text";

describe("text mutation-gap coverage", () => {
  it("trims surrounding whitespace before parsing a relay url", () => {
    expect(normalizeRelayUrl("  relay.example.com  ")).toBe("wss://relay.example.com");
    expect(normalizeRelayUrl(" wss://relay.example.com/nostr ")).toBe(
      "wss://relay.example.com/nostr",
    );
  });

  it("returns null for an unparseable relay url instead of throwing", () => {
    expect(normalizeRelayUrl("wss://[::1")).toBeNull();
  });

  it("strips repeated trailing slashes from the path", () => {
    expect(normalizeRelayUrl("wss://relay.example.com/nostr//")).toBe(
      "wss://relay.example.com/nostr",
    );
  });

  it("treats an uppercase image extension as an image", () => {
    expect(splitBodyText("https://x.example.com/A.JPG")).toEqual([
      { type: "image", url: "https://x.example.com/A.JPG" },
    ]);
  });

  it("does not treat a name that merely starts with an image extension as an image", () => {
    expect(splitBodyText("get https://x.example.com/a.png.bak here")).toEqual([
      { type: "text", text: "get x.example.com/a.png.bak here" },
    ]);
  });

  it("peels a run of trailing punctuation off the image url", () => {
    expect(splitBodyText("見て https://x.example.com/a.jpg。。")).toEqual([
      { type: "text", text: "見て " },
      { type: "image", url: "https://x.example.com/a.jpg" },
      { type: "text", text: "。。" },
    ]);
  });

  it("keeps punctuation inside the url when it is not trailing", () => {
    expect(splitBodyText("https://x.example.com/a(1).jpg")).toEqual([
      { type: "image", url: "https://x.example.com/a(1).jpg" },
    ]);
  });

  it("returns a single empty text part for empty input", () => {
    expect(splitBodyText("")).toEqual([{ type: "text", text: "" }]);
  });

  it("resolves a two-digit #[n] reference", () => {
    const tags = Array.from({ length: 11 }, (_, i) => ["p", String(i).padStart(64, "0")]);
    expect(parseMentions("hey #[10] !", tags)).toEqual([
      { type: "text", text: "hey " },
      { type: "mention", pubkey: "0".repeat(62) + "10" },
      { type: "text", text: " !" },
    ]);
  });

  it("does not convert an npub that is part of an http URL", () => {
    const url = `http://example.com/${npubEncode(PK)}`;
    expect(parseMentions(`see ${url} ok`, [])).toEqual([{ type: "text", text: `see ${url} ok` }]);
  });

  it("orders an emoji at the start of the text before a later mention", () => {
    const tags = [["emoji", "wave", "https://example.com/wave.png"]];
    expect(parseMentions(`:wave: hi nostr:${npubEncode(PK)}`, tags)).toEqual([
      { type: "emoji", shortcode: "wave", url: "https://example.com/wave.png" },
      { type: "text", text: " hi " },
      { type: "mention", pubkey: PK },
    ]);
  });

  it("does not add an empty text segment after a trailing mention", () => {
    expect(parseMentions(`hi nostr:${npubEncode(PK)}`, [])).toEqual([
      { type: "text", text: "hi " },
      { type: "mention", pubkey: PK },
    ]);
  });

  it("returns a single empty text segment for empty content", () => {
    expect(parseMentions("", [])).toEqual([{ type: "text", text: "" }]);
  });

  it("returns null for a note URI", () => {
    expect(pubkeyFromBech32(noteEncode(hex64("a")))).toBeNull();
  });

  it("truncates a long invalid pubkey to the hex prefix", () => {
    expect(shortNpub("not-a-valid-pubkey")).toBe("not-a-va…");
  });
});

describe("text mutation-gap coverage (image set and imeta precedence)", () => {
  it("treats every supported image extension as an image", () => {
    for (const ext of ["png", "apng", "jpg", "jpeg", "gif", "webp", "avif"]) {
      expect(splitBodyText(`see https://a.example/b.${ext}`)).toEqual([
        { type: "text", text: "see " },
        { type: "image", url: `https://a.example/b.${ext}` },
      ]);
    }
  });

  it("keys on the last url when an imeta tag repeats it", () => {
    const map = parseImeta([
      ["imeta", "url https://a.example/1.png", "url https://a.example/2.png"],
    ]);
    expect(map.size).toBe(1);
    expect(map.has("https://a.example/2.png")).toBe(true);
  });
});

describe("isHttpUrl", () => {
  it("accepts http and https regardless of scheme case", () => {
    expect(isHttpUrl("https://example.com/a.png")).toBe(true);
    expect(isHttpUrl("HTTPS://example.com/a.png")).toBe(true);
    expect(isHttpUrl("http://example.com/a.png")).toBe(true);
    expect(isHttpUrl("HTTP://example.com/a.png")).toBe(true);
  });

  it("rejects other schemes and non-strings", () => {
    expect(isHttpUrl("ftp://example.com/a.png")).toBe(false);
    expect(isHttpUrl("https:/example.com/a.png")).toBe(false);
    expect(isHttpUrl("httpsx://example.com/a.png")).toBe(false);
    expect(isHttpUrl(undefined)).toBe(false);
    expect(isHttpUrl(42)).toBe(false);
  });
});

describe("mediaUrlKey", () => {
  it("normalizes scheme, host, default port and fragment", () => {
    expect(mediaUrlKey("HTTPS://EXAMPLE.com:443/Blob#part")).toBe("https://example.com/Blob");
  });

  it("keeps query and path case distinct", () => {
    expect(mediaUrlKey("https://example.com/a.png?w=100")).toBe("https://example.com/a.png?w=100");
    expect(mediaUrlKey("https://example.com/A.png")).not.toBe(
      mediaUrlKey("https://example.com/a.png"),
    );
  });

  it("returns an unparseable URL unchanged", () => {
    expect(mediaUrlKey("not a url")).toBe("not a url");
  });
});

describe("isImetaImage", () => {
  it("accepts every supported image mime type without an extension", () => {
    for (const mime of [
      "image/png",
      "image/apng",
      "image/jpeg",
      "image/gif",
      "image/webp",
      "image/avif",
    ]) {
      expect(isImetaImage("https://example.com/blob", { mime, fallbacks: [] })).toBe(true);
    }
  });

  it("rejects video and other non-image mime types", () => {
    for (const mime of ["video/mp4", "audio/mpeg", "image/svg+xml", "image/tiff"]) {
      expect(isImetaImage("https://example.com/a.png", { mime, fallbacks: [] })).toBe(false);
    }
  });

  it("falls back to the URL extension without a mime type", () => {
    expect(isImetaImage("https://example.com/a.png", { fallbacks: [] })).toBe(true);
    expect(isImetaImage("https://example.com/a.png#part", { fallbacks: [] })).toBe(true);
    expect(isImetaImage("https://example.com/blob", { fallbacks: [] })).toBe(false);
    expect(isImetaImage("https://example.com/a.mp4", { fallbacks: [] })).toBe(false);
  });
});

import { parsePubkey } from "./text";

describe("parsePubkey", () => {
  const pk = hex64("a");

  it("accepts a hex pubkey, trimming whitespace", () => {
    expect(parsePubkey(pk)).toBe(pk);
    expect(parsePubkey(`  ${pk}\n`)).toBe(pk);
  });

  it("accepts npub and nprofile", () => {
    expect(parsePubkey(npubEncode(pk))).toBe(pk);
    expect(parsePubkey(nprofileEncode({ pubkey: pk, relays: [] }))).toBe(pk);
    expect(parsePubkey(` ${npubEncode(pk)} `)).toBe(pk);
  });

  it("rejects other values", () => {
    expect(parsePubkey("")).toBeNull();
    expect(parsePubkey("   ")).toBeNull();
    expect(parsePubkey("not-a-key")).toBeNull();
    expect(parsePubkey(pk.toUpperCase())).toBeNull();
    expect(parsePubkey(pk.slice(1))).toBeNull();
    expect(parsePubkey(`${pk}0`)).toBeNull();
    expect(parsePubkey(noteEncode(pk))).toBeNull();
  });
});

describe("normalizedRelayUrls", () => {
  it("normalizes, dedupes and drops invalid entries", () => {
    expect(
      normalizedRelayUrls([
        "wss://a.example.com/",
        "wss://a.example.com",
        "b.example.com",
        "http://c.example.com",
        "",
      ]),
    ).toEqual(["wss://a.example.com", "wss://b.example.com"]);
  });
});
