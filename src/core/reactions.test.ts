import { describe, expect, it } from "vitest";

import { parseReaction, reactionTargetId } from "./reactions";
import { type NostrEvent } from "../types";

const ev = (content: string, tags: string[][] = [["e", "target"]]): NostrEvent =>
  ({
    id: "r1",
    pubkey: "pk",
    created_at: 1,
    kind: 7,
    tags,
    content,
    sig: "",
  }) as NostrEvent;

describe("reactionTargetId", () => {
  it("takes the last e tag as the target", () => {
    expect(
      reactionTargetId(
        ev("⭐", [
          ["e", "root"],
          ["e", "target"],
        ]),
      ),
    ).toBe("target");
  });

  it("returns null without an e tag", () => {
    expect(reactionTargetId(ev("⭐", []))).toBeNull();
  });
});

describe("parseReaction", () => {
  it("maps plus and empty to a star", () => {
    expect(parseReaction(ev("+"))).toEqual({ type: "glyph", glyph: "⭐" });
    expect(parseReaction(ev(""))).toEqual({ type: "glyph", glyph: "⭐" });
  });

  it("maps minus to thumbs down", () => {
    expect(parseReaction(ev("-"))).toEqual({ type: "glyph", glyph: "👎" });
  });

  it("keeps a literal heart as a heart", () => {
    expect(parseReaction(ev("❤️"))).toEqual({ type: "glyph", glyph: "❤️" });
  });

  it("keeps a single emoji glyph", () => {
    expect(parseReaction(ev("🔥"))).toEqual({ type: "glyph", glyph: "🔥" });
  });

  it("resolves a custom emoji shortcode through the emoji tag", () => {
    const tags = [
      ["e", "target"],
      ["emoji", "squid", "https://example.com/squid.png"],
    ];
    expect(parseReaction(ev(":squid:", tags))).toEqual({
      type: "image",
      url: "https://example.com/squid.png",
    });
  });

  it("rejects a custom emoji without an http image", () => {
    expect(parseReaction(ev(":squid:"))).toBeNull();
    const tags = [
      ["e", "target"],
      ["emoji", "squid", "javascript:alert(1)"],
    ];
    expect(parseReaction(ev(":squid:", tags))).toBeNull();
  });

  it("rejects plain text and long content", () => {
    expect(parseReaction(ev("nice"))).toBeNull();
    expect(parseReaction(ev("🔥🔥🔥🔥🔥🔥🔥🔥🔥"))).toBeNull();
    expect(parseReaction(ev("🔥 fire"))).toBeNull();
  });
});
