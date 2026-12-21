import { describe, expect, it } from "vitest";
import { isAppleWebApp } from "./apple-web-app";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const DESKTOP_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const DESKTOP_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0";
const IOS_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.0.0 Mobile/15E148 Safari/604.1";
const ANDROID_FIREFOX = "Mozilla/5.0 (Android 14; Mobile; rv:126.0) Gecko/126.0 Firefox/126.0";

describe("isAppleWebApp", () => {
  it("detects Home Screen web apps through navigator.standalone", () => {
    expect(
      isAppleWebApp({ standalone: true, userAgent: IPHONE_SAFARI, displayModeStandalone: false }),
    ).toBe(true);
    expect(
      isAppleWebApp({ standalone: true, userAgent: DESKTOP_SAFARI, displayModeStandalone: false }),
    ).toBe(true);
    expect(
      isAppleWebApp({ standalone: true, userAgent: IOS_CHROME, displayModeStandalone: false }),
    ).toBe(true);
  });

  it("detects standalone display mode when navigator.standalone is not reported", () => {
    expect(isAppleWebApp({ userAgent: DESKTOP_SAFARI, displayModeStandalone: true })).toBe(true);
    expect(
      isAppleWebApp({ standalone: false, userAgent: DESKTOP_SAFARI, displayModeStandalone: true }),
    ).toBe(true);
    expect(
      isAppleWebApp({ standalone: false, userAgent: IPHONE_SAFARI, displayModeStandalone: true }),
    ).toBe(true);
    expect(isAppleWebApp({ userAgent: IOS_CHROME, displayModeStandalone: true })).toBe(true);
  });

  it("does not detect browser tabs", () => {
    expect(
      isAppleWebApp({ standalone: false, userAgent: IPHONE_SAFARI, displayModeStandalone: false }),
    ).toBe(false);
    expect(isAppleWebApp({ userAgent: DESKTOP_SAFARI, displayModeStandalone: false })).toBe(false);
    expect(isAppleWebApp({ userAgent: IOS_CHROME, displayModeStandalone: false })).toBe(false);
  });

  it("does not detect installed apps that share the browser profile", () => {
    expect(isAppleWebApp({ userAgent: ANDROID_CHROME, displayModeStandalone: true })).toBe(false);
    expect(isAppleWebApp({ userAgent: DESKTOP_CHROME, displayModeStandalone: true })).toBe(false);
    expect(isAppleWebApp({ userAgent: DESKTOP_EDGE, displayModeStandalone: true })).toBe(false);
    expect(isAppleWebApp({ userAgent: ANDROID_FIREFOX, displayModeStandalone: true })).toBe(false);
    expect(
      isAppleWebApp({
        userAgent: `${DESKTOP_SAFARI} Chrome/126.0.0.0`,
        displayModeStandalone: true,
      }),
    ).toBe(false);
  });

  it("does not treat a version token without a following space as Safari", () => {
    expect(
      isAppleWebApp({
        userAgent: DESKTOP_SAFARI.replace("Version/18.0 ", "Version/18.0X "),
        displayModeStandalone: true,
      }),
    ).toBe(false);
  });

  it("does not treat a lookalike token as Chromium", () => {
    expect(
      isAppleWebApp({
        userAgent: `${DESKTOP_SAFARI} ChromeX/1.0`,
        displayModeStandalone: true,
      }),
    ).toBe(true);
  });
});
