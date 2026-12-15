import { describe, expect, it } from "vitest";

import {
  extendDeadline,
  holdReaction,
  parseReaction,
  reactionFlight,
  reactionTargetId,
} from "./reactions";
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
    expect(parseReaction(ev("🔥🔥🔥🔥🔥🔥🔥🔥"))).toEqual({
      type: "glyph",
      glyph: "🔥🔥🔥🔥🔥🔥🔥🔥",
    });
    expect(parseReaction(ev("🔥🔥🔥🔥🔥🔥🔥🔥🔥"))).toBeNull();
    expect(parseReaction(ev("🔥 fire"))).toBeNull();
  });
});

describe("reactionFlight", () => {
  const card = { left: 100, top: 50, width: 200, height: 100 };
  const stage = { left: 0, top: 0 };

  it("starts outside the card edge and shrinks while flying", () => {
    const flight = reactionFlight(card, stage, [0, 0, 0, 0, 0.5, 0.5]);
    expect(flight.size).toBe(17);
    expect(flight.dur).toBe(2400);
    expect(flight.frames).toHaveLength(4);
    expect(flight.frames[0].transform).toContain("translate(310.2px, 100px)");
    expect(flight.frames[0].transform).toContain("scale(0.7)");
    expect(flight.frames[3].transform).toContain("translate(332.2px, 92.66666666666667px)");
    expect(flight.frames[3].transform).toContain("scale(0.45)");
    expect(flight.frames[1].opacity).toBe(0.6);
  });

  it("computes the exact flight for mid-range random values", () => {
    const flight = reactionFlight(card, { left: 10, top: 20 }, [0.5, 0.25, 0.5, 0.5, 1, 1]);
    expect(flight.size).toBe(19.5);
    expect(flight.dur).toBe(2900);
    expect(flight.frames[0].transform).toBe(
      "translate(190px, 141.7px) translate(-50%,-50%) rotate(12deg) scale(0.7)",
    );
    expect(flight.frames[1].transform).toContain("rotate(16.5deg) scale(1)");
    expect(flight.frames[2].offset).toBe(0.8);
    expect(flight.frames[2].transform).toContain("rotate(26.4deg) scale(0.88)");
    expect(flight.frames[2].opacity).toBeCloseTo(0.45);
    expect(flight.frames[3].transform).toContain("translate(190px, 165.03333333333333px)");
    expect(flight.frames[3].transform).toContain("rotate(30deg) scale(0.45)");
  });

  it("is deterministic for the same random values", () => {
    const rand = [0.3, 0.7, 0.2, 0.9, 0.1, 0.8] as const;
    expect(reactionFlight(card, stage, rand)).toEqual(reactionFlight(card, stage, rand));
  });
});

describe("holdReaction", () => {
  const ev = (id: string) =>
    ({ id, pubkey: "pk", created_at: 1, kind: 7, tags: [], content: "+", sig: "s" }) as never;

  it("holds, dedupes, and caps per target without mutating the input", () => {
    const empty = new Map<string, never[]>();
    const one = holdReaction(empty, "a", ev("r1"));
    expect(empty.size).toBe(0);
    expect(one.get("a")).toHaveLength(1);
    expect(holdReaction(one, "a", ev("r1")).get("a")).toHaveLength(1);
    const full = Array.from({ length: 16 }, (_, i) => i).reduce(
      (buf, i) => holdReaction(buf, "a", ev(`s${i}`)),
      one,
    );
    expect(full.get("a")).toHaveLength(16);
    expect(holdReaction(full, "a", ev("overflow")).get("a")).toHaveLength(16);
  });

  it("evicts the oldest target beyond the buffer cap", () => {
    const filled = Array.from({ length: 65 }, (_, i) => i).reduce(
      (buf, i) => holdReaction(buf, `t${i}`, ev(`r${i}`)),
      new Map(),
    );
    expect(filled.size).toBe(64);
    expect(filled.has("t0")).toBe(false);
    expect(filled.has("t64")).toBe(true);
    const refreshed = holdReaction(filled, "t1", ev("again"));
    const grown = holdReaction(refreshed, "t65", ev("new"));
    expect(grown.has("t1")).toBe(true);
    expect(grown.has("t2")).toBe(false);
  });
});

describe("reactionTargetId", () => {
  it("takes the last e tag and ignores other tags after it", () => {
    const ev = {
      id: "r",
      pubkey: "pk",
      created_at: 1,
      kind: 7,
      tags: [
        ["e", "first"],
        ["p", "someone"],
        ["e", "second"],
        ["p", "other"],
      ],
      content: "+",
      sig: "s",
    } as never;
    expect(reactionTargetId(ev)).toBe("second");
  });
});

describe("parseReaction edges", () => {
  it("trims surrounding whitespace", () => {
    expect(parseReaction(ev(" + "))).toEqual({ type: "glyph", glyph: "⭐" });
  });

  it("rejects shortcodes with extra text around them", () => {
    const tags = [
      ["e", "t"],
      ["emoji", "foo", "https://example.com/foo.png"],
    ];
    expect(parseReaction(ev(":foo:bar", tags))).toBeNull();
    expect(parseReaction(ev("x:foo:", tags))).toBeNull();
  });

  it("matches the emoji tag by name, not just any tag", () => {
    const tags = [
      ["e", "t"],
      ["emoji", "other", "https://example.com/other.png"],
      ["x", "foo", "https://example.com/wrong.png"],
      ["emoji", "foo", "https://example.com/foo.png"],
    ];
    expect(parseReaction(ev(":foo:", tags))).toEqual({
      type: "image",
      url: "https://example.com/foo.png",
    });
  });
});

describe("extendDeadline", () => {
  it("extends to at least 2.5s from now", () => {
    expect(extendDeadline(1000, 0, 900)).toBe(3400);
  });

  it("keeps a later deadline as is", () => {
    expect(extendDeadline(5000, 0, 900)).toBe(5000);
  });

  it("caps at 15s from when the card showed", () => {
    expect(extendDeadline(14900, 0, 14000)).toBe(15000);
    expect(extendDeadline(15000, 0, 14900)).toBe(15000);
  });
});
