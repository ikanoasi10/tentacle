import { describe, expect, it, vi } from "vitest";
import { locale, localeForTag, setLocale, t } from "./i18n";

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
