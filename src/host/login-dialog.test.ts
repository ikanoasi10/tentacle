// @vitest-environment jsdom
import { NosskeyIframeError } from "nosskey-iframe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../core/i18n";
import { closeLoginDialog, openLoginDialog } from "./login-dialog";

const mocks = vi.hoisted(() => ({
  extension: vi.fn(async () => "a".repeat(64)),
  bunker: vi.fn(async () => "b".repeat(64)),
  connectCancel: vi.fn(),
  connectPromise: null as Promise<string> | null,
}));

vi.mock("./login", () => {
  class LoginError extends Error {
    constructor(readonly kind: string) {
      super(kind);
    }
  }
  return {
    LoginError,
    loginErrorKind: (error: unknown) =>
      error instanceof LoginError ? error.kind : ((error as { kind?: string })?.kind ?? "failed"),
    loginWithExtension: mocks.extension,
    loginWithBunker: mocks.bunker,
    loginWithPubkeyInput: (value: string) => {
      if (/^[0-9a-f]{64}$/.test(value.trim())) return value.trim();
      throw new LoginError("invalid");
    },
    startNostrConnect: () => ({
      uri: "nostrconnect://abc?relay=wss%3A%2F%2Frelay.example.com&secret=xyz",
      promise: mocks.connectPromise ?? new Promise<string>(() => {}),
      cancel: mocks.connectCancel,
    }),
  };
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const button = (selector: string) => document.querySelector(selector) as HTMLButtonElement;
const open = (overrides: Partial<Parameters<typeof openLoginDialog>[0]> = {}) =>
  openLoginDialog({
    onPubkey: vi.fn(),
    onNosskey: vi.fn(async () => {}),
    showNosskey: true,
    ...overrides,
  });

beforeEach(() => {
  setLocale("ja");
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  mocks.extension.mockClear();
  mocks.bunker.mockClear();
  mocks.connectCancel.mockClear();
  mocks.connectPromise = null;
});

afterEach(() => {
  closeLoginDialog();
  document.body.innerHTML = "";
});

describe("login dialog", () => {
  it("shows the four choices without a secret-key entry", async () => {
    open();
    open();
    await tick();
    expect(document.querySelectorAll(".tentacle-login-dialog")).toHaveLength(1);
    expect(document.querySelector(".tentacle-login-dialog")?.tagName).toBe("UI-DIALOG");
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("ログイン");
    expect(document.querySelector(".tentacle-login-description")?.textContent).toBe(
      "ログイン方法を選んでください。",
    );
    expect(
      [...document.querySelectorAll(".tentacle-login-choice-group")].map((group) => [
        group.querySelector("button")?.textContent,
        group.querySelector(".tentacle-login-note")?.textContent,
      ]),
    ).toEqual([
      ["拡張機能でログイン", "ブラウザ拡張機能を使います"],
      ["Connectでログイン", "署名アプリでQRコードを読み取るか、bunker URLを入力します"],
      ["公開鍵を入力", "npubやnprofile、公開鍵を直接入力します"],
      ["Nosskeyでログイン", "Nosskeyでパスキーを使ってログインします"],
    ]);
    expect(document.body.textContent).not.toContain("nsec");
  });

  it("hides the Nosskey choice when told to", () => {
    open({ showNosskey: false });
    expect(document.querySelector(".tentacle-login-nosskey")).toBeNull();
    expect(
      [...document.querySelectorAll(".tentacle-login-choice-group button")].map(
        (el) => el.textContent,
      ),
    ).not.toContain("Nosskeyでログイン");
  });

  it("returns the public key from the extension and closes", async () => {
    const onPubkey = vi.fn(() => {
      expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
    });
    open({ onPubkey });
    button(".tentacle-login-extension").click();
    await tick();
    expect(onPubkey).toHaveBeenCalledWith("a".repeat(64));
  });

  it("shows the Connect QR code and cancels on back", async () => {
    open();
    button(".tentacle-login-connect").click();
    await tick();
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("Connectでログイン");
    expect(document.querySelector(".tentacle-login-qr svg")).not.toBeNull();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe(
      "接続を待っています",
    );
    button(".tentacle-login-connect-back").click();
    expect(mocks.connectCancel).toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("ログイン");
  });

  it("returns the public key from a bunker URL", async () => {
    const onPubkey = vi.fn();
    open({ onPubkey });
    button(".tentacle-login-connect").click();
    const input = document.querySelector(".tentacle-login-bunker-input") as HTMLInputElement;
    input.value = "bunker://abc?relay=wss://relay.example.com";
    button(".tentacle-login-bunker-action").click();
    await tick();
    expect(mocks.bunker).toHaveBeenCalledWith(
      "bunker://abc?relay=wss://relay.example.com",
      expect.any(Function),
    );
    expect(onPubkey).toHaveBeenCalledWith("b".repeat(64));
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("only links to https auth pages and restarts the QR code after a bunker failure", async () => {
    mocks.bunker.mockImplementationOnce(async (_input: string, onAuth?: (url: string) => void) => {
      onAuth?.("javascript:alert(1)");
      expect(document.querySelector(".tentacle-login-status a")).toBeNull();
      onAuth?.("https://signer.example.com/auth");
      expect((document.querySelector(".tentacle-login-status a") as HTMLAnchorElement).href).toBe(
        "https://signer.example.com/auth",
      );
      throw Object.assign(new Error("invalid"), { kind: "invalid" });
    });
    open();
    button(".tentacle-login-connect").click();
    const input = document.querySelector(".tentacle-login-bunker-input") as HTMLInputElement;
    input.value = "bunker://abc";
    button(".tentacle-login-bunker-action").click();
    await tick();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toContain(
      "bunker URLとして読み取れませんでした",
    );
    expect(document.querySelector(".tentacle-login-qr svg")).not.toBeNull();
  });

  it("accepts a public key and refuses a secret key", async () => {
    const onPubkey = vi.fn();
    open({ onPubkey });
    button(".tentacle-login-pubkey").click();
    const input = document.querySelector(".tentacle-login-pubkey-input") as HTMLInputElement;
    input.value = "nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq";
    button(".tentacle-login-pubkey-action").click();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toContain(
      "秘密鍵は入力できません",
    );
    expect(onPubkey).not.toHaveBeenCalled();
    input.value = "c".repeat(64);
    button(".tentacle-login-pubkey-action").click();
    expect(onPubkey).toHaveBeenCalledWith("c".repeat(64));
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("disables choices while Nosskey is pending and closes on success", async () => {
    let resolveLogin: () => void = () => {};
    const onNosskey = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveLogin = resolve;
        }),
    );
    open({ onNosskey });
    button(".tentacle-login-nosskey").click();
    expect(button(".tentacle-login-extension").disabled).toBe(true);
    expect(button(".tentacle-login-nosskey").disabled).toBe(true);
    expect(document.querySelector(".tentacle-login-dialog")?.getAttribute("dismissible")).toBe(
      "false",
    );
    expect(document.querySelector(".tentacle-login-status")?.textContent).toContain(
      "Nosskeyの画面で許可してください",
    );
    button(".tentacle-login-close").click();
    await tick();
    expect(document.querySelector(".tentacle-login-dialog")).not.toBeNull();
    resolveLogin();
    await tick();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("shows a nosskey.app link for NO_KEY and lets the user retry", async () => {
    const onNosskey = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new NosskeyIframeError("NO_KEY", "no key"))
      .mockResolvedValueOnce(undefined);
    open({ onNosskey });
    button(".tentacle-login-nosskey").click();
    await tick();
    const status = document.querySelector(".tentacle-login-status") as HTMLElement;
    expect(status.textContent).toContain("Nosskeyのパスキーが見つかりませんでした");
    expect((status.querySelector("a") as HTMLAnchorElement).href).toBe("https://nosskey.app/");
    expect(button(".tentacle-login-nosskey").disabled).toBe(false);
    button(".tentacle-login-nosskey").click();
    await tick();
    expect(onNosskey).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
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
    open({ themeSource: () => themeSource });
    const overlay = document.querySelector(".tentacle-login-card") as HTMLElement;
    Object.entries(tokens).forEach(([token, value]) =>
      expect(overlay.style.getPropertyValue(token)).toBe(value),
    );
    expect(overlay.style.colorScheme).toBe("light");
    const style = document.querySelector("style[data-tentacle-login-dialog]")?.textContent;
    Object.keys(tokens).forEach((token) => expect(style).toContain(`var(${token},`));
    themeSource.style.setProperty("--t-panel-bg", "#123456");
    await tick();
    expect(overlay.style.getPropertyValue("--t-panel-bg")).toBe("#123456");
    expect(overlay.style.colorScheme).toBe("dark");
    const nextSource = document.createElement("div");
    nextSource.style.setProperty("--t-panel-bg", "#abcdef");
    themeSource.replaceWith(nextSource);
    themeSource = nextSource;
    await tick();
    expect(overlay.style.getPropertyValue("--t-panel-bg")).toBe("#abcdef");
    closeLoginDialog();
    themeSource.style.setProperty("--t-panel-bg", "#654321");
    await tick();
    expect(overlay.style.getPropertyValue("--t-panel-bg")).toBe("#abcdef");
  });

  it("shows English choices when the locale is English", () => {
    setLocale("en");
    open();
    expect(button(".tentacle-login-extension").textContent).toBe("Log in with an extension");
    expect(button(".tentacle-login-connect").textContent).toBe("Log in with Connect");
    expect(button(".tentacle-login-pubkey").textContent).toBe("Enter a public key");
    expect(button(".tentacle-login-nosskey").textContent).toBe("Log in with Nosskey");
    expect(document.querySelector(".tentacle-login-description")?.textContent).toBe(
      "Choose how to log in.",
    );
  });

  it("moves focus to the card on open and back on close", async () => {
    const before = document.createElement("button");
    document.body.appendChild(before);
    before.focus();
    open();
    await tick();
    expect(document.activeElement).toBe(document.querySelector(".tentacle-login-card"));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("closes on Escape, backdrop press, and the close button while idle", async () => {
    open();
    await tick();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
    open();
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
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
    open();
    await tick();
    button(".tentacle-login-close").click();
    await tick();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });
});
