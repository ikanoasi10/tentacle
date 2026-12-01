import { describe, expect, it } from "vitest";
import { contentWarning, type NostrEvent } from "./core";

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
