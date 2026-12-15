import { describe, expect, it } from "vitest";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { VerifiedCache } from "./verified";

describe("VerifiedCache", () => {
  it("verifies once and still rejects a tampered copy with the same id", () => {
    const ev = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    const cache = new VerifiedCache();
    expect(cache.verify(ev)).toBe(true);
    expect(cache.verify(ev)).toBe(true);
    expect(cache.verify({ ...ev, content: "tampered" })).toBe(false);
  });

  it("rejects an invalid signature", () => {
    const ev = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    expect(new VerifiedCache().verify({ ...ev, sig: "0".repeat(128) })).toBe(false);
  });
});
