import { describe, expect, it } from "vitest";
import { pubkeyColor } from "./pubkey-color";

describe("pubkeyColor", () => {
  it("uses the first six hex digits as a colour", () => {
    expect(pubkeyColor("abcdef" + "0".repeat(58))).toBe("#abcdef");
  });
});
