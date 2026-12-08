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
  it("returns the strings for the current locale", () => {
    setLocale("ja");
    expect(t().loginButton).toBe("リレーリストから追加");
    expect(t().addRelay).toBe("リレーを追加");
    expect(t().pubkeySearching).toBe(
      "公開鍵を設定しました。検索リレーからリレーリストを探しています…",
    );
    setLocale("en");
    expect(t().loginButton).toBe("Add from your relay list");
    expect(t().addRelay).toBe("Add relay");
    expect(t().pubkeySearching).toBe(
      "Public key set. Searching lookup relays for your relay list…",
    );
    setLocale("ja");
  });

  it("pins the data saver strings in both locales", () => {
    setLocale("ja");
    expect(t().dataSaver).toBe("データセーバー");
    expect(t().dataSaverNote).toBe("有効にすると、画像表示を省略します");
    expect(t().removeRelay).toBe("リレーを削除");
    setLocale("en");
    expect(t().dataSaver).toBe("Data saver");
    expect(t().dataSaverNote).toBe("When on, image display is omitted");
    expect(t().removeRelay).toBe("Remove relay");
    setLocale("ja");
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
