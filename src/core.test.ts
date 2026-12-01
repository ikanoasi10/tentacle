import { describe, expect, it } from "vitest";
import { looksLikeGarbage } from "./core";

describe("looksLikeGarbage", () => {
  it("passes normal Japanese prose", () => {
    expect(looksLikeGarbage("今日はいい天気ですね。散歩に行ってきます！")).toBe(false);
  });

  it("passes English prose and mixed emoji posts", () => {
    expect(looksLikeGarbage("hello nostr, this is a test post")).toBe(false);
    expect(
      looksLikeGarbage("おはようございます☀️今日も一日がんばりましょう、よろしくお願いします"),
    ).toBe(false);
  });

  it("drops empty content", () => {
    expect(looksLikeGarbage("   ")).toBe(true);
  });

  it("drops long base64 blobs", () => {
    const blob =
      "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ejAxMjM0" +
      "NTY3ODkrL09QUVJTVFVWV1hZWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ejAxMjM0NTY3ODk=";
    expect(looksLikeGarbage(blob)).toBe(true);
  });

  it("drops symbol spam", () => {
    expect(looksLikeGarbage("!@#$%^&*()_+{}|:<>?~`-=[]\\;',./!@#$%^&*()_+")).toBe(true);
  });
});
