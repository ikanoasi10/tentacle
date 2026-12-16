import { describe, expect, it } from "vitest";
import { feedMode, isFollowFeed, onRelays, type ViewerState } from "./state";

const state = (patch: Partial<ViewerState>): ViewerState => ({
  relays: [],
  positions: {},
  theme: "dark",
  customTheme: { bg: "#000000", surface: "#111111", accent: "#ffffff" },
  dataSaver: false,
  ...patch,
});

describe("viewer state", () => {
  it("only follows with a pubkey and only buzzes when enabled", () => {
    expect(isFollowFeed(state({ feed: "follow" }))).toBe(true);
    expect(isFollowFeed(state({ feed: "buzz" }))).toBe(false);
    expect(feedMode(state({ feed: "follow", pubkey: "a".repeat(64) }), true)).toBe("follow");
    expect(feedMode(state({ feed: "follow" }), true)).toBe("public");
    expect(feedMode(state({ feed: "buzz" }), true)).toBe("buzz");
    expect(feedMode(state({ feed: "buzz" }), false)).toBe("public");
    expect(feedMode(state({}), true)).toBe("public");
  });

  it("lists only relays that are on", () => {
    expect(
      onRelays(
        state({
          relays: [
            { url: "wss://a.example.com", on: true },
            { url: "wss://b.example.com", on: false },
          ],
        }),
      ),
    ).toEqual(["wss://a.example.com"]);
  });
});
