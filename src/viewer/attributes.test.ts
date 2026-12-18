import { describe, expect, it } from "vitest";
import {
  parseCustomThemeAttribute,
  parseFeedAttribute,
  parsePubkeyAttribute,
  parseRelaysAttribute,
  parseThemeAttribute,
} from "./attributes";

describe("attribute parsers", () => {
  it("parses theme values", () => {
    expect(parseThemeAttribute(null)).toBeUndefined();
    expect(parseThemeAttribute("  ")).toBeUndefined();
    expect(parseThemeAttribute(" light ")).toBe("light");
    expect(parseThemeAttribute("dark")).toBe("dark");
    expect(parseThemeAttribute("custom")).toBe("custom");
    expect(parseThemeAttribute("sepia")).toBeNull();
  });

  it("parses feed values", () => {
    expect(parseFeedAttribute(null)).toBeUndefined();
    expect(parseFeedAttribute("")).toBeUndefined();
    expect(parseFeedAttribute("public")).toBeUndefined();
    expect(parseFeedAttribute(" follow ")).toBe("follow");
    expect(parseFeedAttribute("buzz")).toBe("buzz");
    expect(parseFeedAttribute("home")).toBeNull();
  });

  it("parses pubkey values", () => {
    const pk = "a".repeat(64);
    expect(parsePubkeyAttribute(null)).toBeUndefined();
    expect(parsePubkeyAttribute("  ")).toBeUndefined();
    expect(parsePubkeyAttribute(` ${pk} `)).toBe(pk);
    expect(parsePubkeyAttribute("session")).toBeNull();
    expect(parsePubkeyAttribute("A".repeat(64))).toBeNull();
  });

  it("parses relay values", () => {
    expect(parseRelaysAttribute(null)).toEqual([]);
    expect(parseRelaysAttribute("  ")).toEqual([]);
    expect(
      parseRelaysAttribute(
        " wss://relay.example.com/  wss://relay.example.com wss://other.example.com ",
      ),
    ).toEqual([
      { url: "wss://relay.example.com", on: true },
      { url: "wss://other.example.com", on: true },
    ]);
    expect(parseRelaysAttribute("wss://relay.example.com https://relay.example.com")).toBeNull();
  });

  it("parses custom theme values", () => {
    expect(parseCustomThemeAttribute(null)).toBeUndefined();
    expect(parseCustomThemeAttribute(" ")).toBeUndefined();
    expect(parseCustomThemeAttribute(" #aabbcc , #ddeeff , #112233 ")).toEqual({
      bg: "#aabbcc",
      surface: "#ddeeff",
      accent: "#112233",
    });
    expect(parseCustomThemeAttribute("#aabbcc,#ddeeff")).toBeNull();
    expect(parseCustomThemeAttribute("#aabbcc,#ddeeff,red")).toBeNull();
    expect(parseCustomThemeAttribute("#aabbcc,#ddeeff,#112233,#445566")).toBeNull();
  });
});
