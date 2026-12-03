import { describe, expect, it } from "vitest";
import { resolveLocale, setLocale, t } from "./i18n";

describe("resolveLocale", () => {
  it("prefers the element lang over the document lang", () => {
    expect(resolveLocale("en", "ja")).toBe("en");
    expect(resolveLocale("ja", "en")).toBe("ja");
  });

  it("falls back to the document lang, then to Japanese", () => {
    expect(resolveLocale(null, "en-US")).toBe("en");
    expect(resolveLocale(undefined, undefined)).toBe("ja");
    expect(resolveLocale("", "")).toBe("ja");
  });

  it("maps any other specified language to English", () => {
    expect(resolveLocale("fr")).toBe("en");
    expect(resolveLocale(null, "de-DE")).toBe("en");
  });
});

describe("t", () => {
  it("returns the strings for the current locale", () => {
    setLocale("ja");
    expect(t().loginButton).toBe("リレーリストから追加");
    setLocale("en");
    expect(t().loginButton).toBe("Add from your relay list");
    expect(t().profFetching(1)).toContain("1 person");
    expect(t().profFetching(2)).toContain("2 people");
    setLocale("ja");
  });
});
