import { describe, expect, it } from "vitest";
import { isAppleWebApp } from "./apple-web-app";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPAD_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const DESKTOP_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0";
const IOS_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.0.0 Mobile/15E148 Safari/604.1";

describe("isAppleWebApp", () => {
  it("detects Home Screen web apps through navigator.standalone", () => {
    expect(
      isAppleWebApp({ standalone: true, userAgent: IPHONE_SAFARI, displayModeStandalone: false }),
    ).toBe(true);
    expect(
      isAppleWebApp({ standalone: true, userAgent: IPAD_SAFARI, displayModeStandalone: false }),
    ).toBe(true);
    expect(
      isAppleWebApp({ standalone: true, userAgent: IOS_CHROME, displayModeStandalone: false }),
    ).toBe(true);
  });

  it("detects Dock web apps through standalone display mode with a Safari user agent", () => {
    expect(isAppleWebApp({ userAgent: MAC_SAFARI, displayModeStandalone: true })).toBe(true);
    expect(
      isAppleWebApp({ standalone: false, userAgent: MAC_SAFARI, displayModeStandalone: true }),
    ).toBe(true);
  });

  it("does not detect browser tabs", () => {
    expect(
      isAppleWebApp({ standalone: false, userAgent: IPHONE_SAFARI, displayModeStandalone: false }),
    ).toBe(false);
    expect(isAppleWebApp({ userAgent: MAC_SAFARI, displayModeStandalone: false })).toBe(false);
    expect(isAppleWebApp({ userAgent: IOS_CHROME, displayModeStandalone: false })).toBe(false);
  });

  it("does not detect Chromium installed apps, which share the browser profile", () => {
    expect(isAppleWebApp({ userAgent: ANDROID_CHROME, displayModeStandalone: true })).toBe(false);
    expect(isAppleWebApp({ userAgent: DESKTOP_CHROME, displayModeStandalone: true })).toBe(false);
    expect(isAppleWebApp({ userAgent: DESKTOP_EDGE, displayModeStandalone: true })).toBe(false);
  });
});
