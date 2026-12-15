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

  it("rejects malformed events instead of throwing", () => {
    const cache = new VerifiedCache();
    expect(cache.verify({ id: "x" } as never)).toBe(false);
    expect(cache.verify("x" as never)).toBe(false);
    const ev = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    expect(cache.verify(ev)).toBe(true);
    expect(cache.verify({ ...ev, tags: null } as never)).toBe(false);
  });

  it("evicts the oldest id beyond a small cap", () => {
    const cache = new VerifiedCache(2);
    const events = [1, 2, 3].map((n) =>
      finalizeEvent(
        { kind: 1, created_at: 100 + n, tags: [], content: `hi ${n}` },
        generateSecretKey(),
      ),
    );
    const forged = (ev: (typeof events)[number]) =>
      JSON.parse(JSON.stringify({ ...ev, sig: "0".repeat(128) }));
    expect(cache.verify(events[0])).toBe(true);
    expect(cache.verify(events[1])).toBe(true);
    expect(cache.verify(forged(events[0]))).toBe(true);
    expect(cache.verify(events[2])).toBe(true);
    expect(cache.verify(forged(events[0]))).toBe(false);
    expect(cache.verify(forged(events[2]))).toBe(true);
  });

  it("rejects an invalid signature", () => {
    const ev = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    const forged = JSON.parse(JSON.stringify({ ...ev, sig: "0".repeat(128) }));
    expect(new VerifiedCache().verify(forged)).toBe(false);
  });
});
