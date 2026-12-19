// @vitest-environment jsdom
import { NosskeyIframeError } from "nosskey-iframe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../core/i18n";
import { closeLoginChooser, openLoginChooser } from "./login-chooser";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const button = (selector: string) => document.querySelector(selector) as HTMLButtonElement;

beforeEach(() => {
  setLocale("ja");
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

afterEach(() => {
  closeLoginChooser();
  document.body.innerHTML = "";
});

describe("login chooser", () => {
  it("keeps nostr-login available and closes before launching it", () => {
    const onNostrLogin = vi.fn(() => {
      expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
    });
    const onNosskey = vi.fn(async () => {});
    openLoginChooser({ onNostrLogin, onNosskey });
    openLoginChooser({ onNostrLogin, onNosskey });
    expect(document.querySelectorAll(".tentacle-login-chooser")).toHaveLength(1);
    const header = document.querySelector(".tentacle-login-header") as HTMLElement;
    expect(header.querySelector(".tentacle-login-title")?.textContent).toBe("ログイン");
    expect(header.querySelector(".tentacle-login-close")?.getAttribute("aria-label")).toBe(
      "閉じる",
    );
    const card = document.querySelector(".tentacle-login-card") as HTMLElement;
    const description = document.getElementById(
      card.getAttribute("aria-describedby") as string,
    ) as HTMLElement;
    expect(description.className).toBe("tentacle-login-description");
    expect(description.textContent).toBe("Nostr Login または Nosskey でログインできます。");
    expect(
      description.compareDocumentPosition(
        document.querySelector(".tentacle-login-choice-group") as HTMLElement,
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    for (const selector of [".tentacle-login-nostr-login", ".tentacle-login-nosskey"]) {
      const describedBy = button(selector).getAttribute("aria-describedby") as string;
      expect(document.getElementById(describedBy)?.className).toBe("tentacle-login-note");
    }
    expect(
      [...document.querySelectorAll(".tentacle-login-choice-group")].map((group) => [
        group.querySelector("button")?.textContent,
        group.querySelector(".tentacle-login-note")?.textContent,
      ]),
    ).toEqual([
      ["Nostr Loginでログイン", "拡張機能や公開鍵の直接入力、Connectでログインします"],
      ["Nosskeyでログイン", "Nosskeyでパスキーを使ってログインします"],
    ]);
    const groups = document.querySelectorAll(".tentacle-login-choice-group");
    const status = document.querySelector(".tentacle-login-status") as HTMLElement;
    expect(status.textContent).toBe("");
    expect(status.parentElement).toBe(groups[1]);
    expect(document.activeElement).toBe(document.querySelector(".tentacle-login-card"));
    const shiftTab = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button(".tentacle-login-nosskey"));
    (document.querySelector(".tentacle-login-card") as HTMLElement).focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button(".tentacle-login-close"));

    button(".tentacle-login-nostr-login").click();
    expect(onNostrLogin).toHaveBeenCalledTimes(1);
    expect(onNosskey).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
  });

  it("disables choices while Nosskey is pending and closes on success", async () => {
    let resolveLogin: () => void = () => {};
    const onNosskey = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveLogin = resolve;
        }),
    );
    openLoginChooser({ onNostrLogin: vi.fn(), onNosskey });
    button(".tentacle-login-nosskey").click();

    expect(onNosskey).toHaveBeenCalledTimes(1);
    expect(button(".tentacle-login-nostr-login").disabled).toBe(true);
    expect(button(".tentacle-login-nosskey").disabled).toBe(true);
    expect(document.activeElement).toBe(document.querySelector(".tentacle-login-card"));
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(document.querySelector(".tentacle-login-card"));
    expect(document.querySelector(".tentacle-login-status")?.textContent).toContain(
      "Nosskeyの画面で許可してください",
    );
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".tentacle-login-chooser")).not.toBeNull();

    resolveLogin();
    await tick();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
  });

  it("shows a nosskey.app link for NO_KEY and lets the user retry", async () => {
    const onNosskey = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new NosskeyIframeError("NO_KEY", "no key"))
      .mockResolvedValueOnce(undefined);
    openLoginChooser({ onNostrLogin: vi.fn(), onNosskey });
    button(".tentacle-login-nosskey").click();
    await tick();

    const status = document.querySelector(".tentacle-login-status") as HTMLElement;
    expect(status.textContent).toContain("Nosskeyのパスキーが見つかりませんでした");
    const link = status.querySelector("a") as HTMLAnchorElement;
    expect(link.href).toBe("https://nosskey.app/");
    expect(link.target).toBe("_blank");
    expect(link.rel).toContain("noopener");
    expect(button(".tentacle-login-nosskey").disabled).toBe(false);

    button(".tentacle-login-nosskey").click();
    await tick();
    expect(onNosskey).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
  });

  it("shows English choices when the locale is English", () => {
    setLocale("en");
    openLoginChooser({ onNostrLogin: vi.fn(), onNosskey: vi.fn(async () => {}) });
    expect(button(".tentacle-login-nostr-login").textContent).toBe("Log in with Nostr Login");
    expect(button(".tentacle-login-nosskey").textContent).toBe("Log in with Nosskey");
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("Login");
    expect(document.querySelector(".tentacle-login-description")?.textContent).toBe(
      "You can log in with Nostr Login or Nosskey.",
    );
    expect(
      [...document.querySelectorAll(".tentacle-login-note")].map((el) => el.textContent),
    ).toEqual([
      "Use an extension, enter a public key directly, or use Connect to log in",
      "Use a passkey with Nosskey to log in",
    ]);
  });

  it("closes on Escape and backdrop click while idle", () => {
    openLoginChooser({ onNostrLogin: vi.fn(), onNosskey: vi.fn(async () => {}) });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();

    openLoginChooser({ onNostrLogin: vi.fn(), onNosskey: vi.fn(async () => {}) });
    const overlay = document.querySelector(".tentacle-login-chooser") as HTMLElement;
    overlay.click();
    expect(document.querySelector(".tentacle-login-chooser")).not.toBeNull();
    overlay.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    overlay.click();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
  });
});
