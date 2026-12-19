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
  it("keeps nostr-login available and closes before launching it", async () => {
    const onNostrLogin = vi.fn(() => {
      expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
    });
    const onNosskey = vi.fn(async () => {});
    openLoginChooser({ onNostrLogin, onNosskey });
    openLoginChooser({ onNostrLogin, onNosskey });
    await tick();
    expect(document.querySelectorAll(".tentacle-login-chooser")).toHaveLength(1);
    expect(document.querySelector(".tentacle-login-chooser")?.tagName).toBe("UI-DIALOG");
    expect(document.querySelector(".tentacle-login-backdrop")?.tagName).toBe("UI-DIALOG-BACKDROP");
    const header = document.querySelector(".tentacle-login-header") as HTMLElement;
    expect(header.querySelector(".tentacle-login-title")?.textContent).toBe("ログイン");
    expect(header.querySelector(".tentacle-login-close")?.getAttribute("aria-label")).toBe(
      "閉じる",
    );
    const card = document.querySelector(".tentacle-login-card") as HTMLElement;
    expect(card.tagName).toBe("UI-DIALOG-CONTENT");
    expect(card.getAttribute("role")).toBe("dialog");
    expect(document.querySelector(".tentacle-login-chooser")?.getAttribute("modal")).toBe(
      "trap-focus",
    );
    expect(card.hasAttribute("inline")).toBe(true);
    expect(card.getAttribute("initial-focus")).toBe("content");
    expect(header.querySelector(".tentacle-login-title")?.tagName).toBe("UI-DIALOG-TITLE");
    expect(header.querySelector("ui-dialog-close")).not.toBeNull();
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
    expect(document.querySelector(".tentacle-login-chooser")?.getAttribute("dismissible")).toBe(
      "false",
    );
    expect(document.querySelector(".tentacle-login-status")?.textContent).toContain(
      "Nosskeyの画面で許可してください",
    );
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    const backdrop = document.querySelector(".tentacle-login-backdrop") as HTMLElement;
    backdrop.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, clientX: 5, clientY: 5 }),
    );
    backdrop.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: 5, clientY: 5 }),
    );
    button(".tentacle-login-close").click();
    await tick();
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
    expect(document.querySelector(".tentacle-login-chooser")?.hasAttribute("dismissible")).toBe(
      false,
    );

    button(".tentacle-login-nosskey").click();
    await tick();
    expect(onNosskey).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
  });

  it("follows the host theme tokens and their changes while open", async () => {
    const tokens = {
      "--t-text": "#14171a",
      "--t-panel-bg": "#e8eff1",
      "--t-border": "#b9cbd4",
      "--t-shadow": "#33505f26",
      "--t-accent-text": "#2f6b8a",
      "--t-border-strong": "#8fa9b8",
      "--t-btn-bg": "#0d6fc4",
      "--t-btn-text": "#ffffff",
      "--t-muted": "#536471",
      "--t-accent": "#0d6fc4",
    };
    let themeSource = document.createElement("div");
    Object.entries(tokens).forEach(([token, value]) => themeSource.style.setProperty(token, value));
    document.body.appendChild(themeSource);
    openLoginChooser({
      onNostrLogin: vi.fn(),
      onNosskey: vi.fn(async () => {}),
      themeSource: () => themeSource,
    });
    const overlay = document.querySelector(".tentacle-login-card") as HTMLElement;
    Object.entries(tokens).forEach(([token, value]) =>
      expect(overlay.style.getPropertyValue(token)).toBe(value),
    );
    expect(overlay.style.colorScheme).toBe("light");
    const style = document.querySelector("style[data-tentacle-login-chooser]")?.textContent;
    Object.keys(tokens).forEach((token) => expect(style).toContain(`var(${token},`));
    expect(style).toContain("color-mix(in srgb, var(--t-btn-bg,#22345a) 82%, black)");
    expect(style).toContain("z-index:9999");

    themeSource.style.setProperty("--t-panel-bg", "#123456");
    themeSource.style.removeProperty("--t-btn-bg");
    await tick();
    expect(overlay.style.getPropertyValue("--t-panel-bg")).toBe("#123456");
    expect(overlay.style.getPropertyValue("--t-btn-bg")).toBe("");
    expect(overlay.style.colorScheme).toBe("dark");

    const nextSource = document.createElement("div");
    nextSource.style.setProperty("--t-panel-bg", "#abcdef");
    themeSource.replaceWith(nextSource);
    themeSource = nextSource;
    await tick();
    expect(overlay.style.getPropertyValue("--t-panel-bg")).toBe("#abcdef");

    closeLoginChooser();
    themeSource.style.setProperty("--t-panel-bg", "#654321");
    await tick();
    expect(overlay.style.getPropertyValue("--t-panel-bg")).toBe("#abcdef");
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

  it("follows data-theme changes and the source color scheme", async () => {
    const sheet = document.createElement("style");
    sheet.textContent =
      ".theme-src { --t-panel-bg:#0b101d; } .theme-src[data-theme=light] { --t-panel-bg:#e8eff1; }";
    document.head.appendChild(sheet);
    const themeSource = document.createElement("div");
    themeSource.className = "theme-src";
    document.body.appendChild(themeSource);
    openLoginChooser({
      onNostrLogin: vi.fn(),
      onNosskey: vi.fn(async () => {}),
      themeSource: () => themeSource,
    });
    const card = document.querySelector(".tentacle-login-card") as HTMLElement;
    expect(card.style.getPropertyValue("--t-panel-bg")).toBe("#0b101d");
    expect(card.style.colorScheme).toBe("dark");

    themeSource.setAttribute("data-theme", "light");
    await tick();
    expect(card.style.getPropertyValue("--t-panel-bg")).toBe("#e8eff1");
    expect(card.style.colorScheme).toBe("light");

    themeSource.style.colorScheme = "dark";
    await tick();
    expect(card.style.colorScheme).toBe("dark");

    themeSource.style.removeProperty("color-scheme");
    themeSource.style.setProperty("--t-panel-bg", "#fff");
    await tick();
    expect(card.style.colorScheme).toBe("light");
    themeSource.style.setProperty("--t-panel-bg", "red");
    await tick();
    expect(card.style.colorScheme).toBe("normal");
  });

  it("moves focus to the card on open and back on close", async () => {
    const before = document.createElement("button");
    document.body.appendChild(before);
    before.focus();
    openLoginChooser({ onNostrLogin: vi.fn(), onNosskey: vi.fn(async () => {}) });
    await tick();
    expect(document.activeElement).toBe(document.querySelector(".tentacle-login-card"));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("closes on Escape, backdrop press, and the close button while idle", async () => {
    openLoginChooser({ onNostrLogin: vi.fn(), onNosskey: vi.fn(async () => {}) });
    await tick();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();

    openLoginChooser({ onNostrLogin: vi.fn(), onNosskey: vi.fn(async () => {}) });
    await tick();
    const backdrop = document.querySelector(".tentacle-login-backdrop") as HTMLElement;
    backdrop.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, clientX: 5, clientY: 5 }),
    );
    backdrop.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: 5, clientY: 5 }),
    );
    backdrop.click();
    await tick();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();

    openLoginChooser({ onNostrLogin: vi.fn(), onNosskey: vi.fn(async () => {}) });
    await tick();
    button(".tentacle-login-close").click();
    await tick();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
  });
});
