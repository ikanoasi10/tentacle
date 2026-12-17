import { afterEach, describe, expect, it, vi } from "vitest";
import { locale, localeForTag, resolveLocale, setLocale, t } from "./i18n";

describe("localeForTag", () => {
  it("maps Japanese tags to ja and everything else to en", () => {
    expect(localeForTag("ja")).toBe("ja");
    expect(localeForTag("ja-JP")).toBe("ja");
    expect(localeForTag("en-US")).toBe("en");
    expect(localeForTag("fr")).toBe("en");
    expect(localeForTag("de-DE")).toBe("en");
  });

  it("normalizes POSIX-style tags through the SDK helper", () => {
    expect(localeForTag("en_US")).toBe("en");
    expect(localeForTag("ja_JP")).toBe("ja");
  });

  it("defaults to Japanese when no usable tag exists", () => {
    expect(localeForTag(undefined)).toBe("ja");
    expect(localeForTag(null)).toBe("ja");
    expect(localeForTag("??")).toBe("ja");
  });
});

describe("t", () => {
  it("switches the string table with the locale", () => {
    setLocale("ja");
    const ja = t();
    setLocale("en");
    expect(t()).not.toBe(ja);
    expect(t().loginButton).not.toBe(ja.loginButton);
    setLocale("ja");
    expect(t()).toBe(ja);
  });
});

describe("locale state", () => {
  it("defaults to ja before any setLocale call", async () => {
    vi.resetModules();
    const fresh = await import("./i18n");
    expect(fresh.locale()).toBe("ja");
  });

  it("reports the locale most recently set", () => {
    setLocale("en");
    expect(locale()).toBe("en");
    setLocale("ja");
    expect(locale()).toBe("ja");
  });
});

describe("resolveLocale", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubBrowser(languages: string[], language?: string) {
    vi.stubGlobal("document", { documentElement: { closest: () => null } });
    vi.stubGlobal("navigator", { languages, language });
  }

  const noLang = { closest: () => null } as unknown as Element;
  const withLang = (lang: string) =>
    ({
      closest: () => ({ getAttribute: () => lang }),
    }) as unknown as Element;

  it("falls back to the browser language when no lang is set", () => {
    stubBrowser(["ja-JP", "en-US"], "en-US");
    expect(resolveLocale(noLang)).toBe("ja");
    stubBrowser(["en-US", "ja-JP"], "ja-JP");
    expect(resolveLocale(noLang)).toBe("en");
    stubBrowser(["fr-FR"], "fr-FR");
    expect(resolveLocale(noLang)).toBe("en");
  });

  it("defaults to Japanese when the browser language is unusable", () => {
    stubBrowser(["??"], "??");
    expect(resolveLocale(noLang)).toBe("ja");
    stubBrowser([], undefined);
    expect(resolveLocale(noLang)).toBe("ja");
  });

  it("prefers a usable lang over the browser language, and skips an unusable one", () => {
    stubBrowser(["ja-JP"], "ja-JP");
    expect(resolveLocale(withLang("en"))).toBe("en");
    expect(resolveLocale(withLang("??"))).toBe("ja");
    stubBrowser(["en-US"], "en-US");
    expect(resolveLocale(withLang("ja"))).toBe("ja");
    expect(resolveLocale(withLang("??"))).toBe("en");
  });
});
