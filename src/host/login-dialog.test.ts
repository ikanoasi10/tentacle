// @vitest-environment jsdom
import { npubEncode } from "nostr-tools/nip19";
import { NosskeyIframeError } from "nosskey-iframe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPY_CHECK_MS } from "../constants";
import { setLocale } from "../core/i18n";
import { shortNpub } from "../core/text";
import { closeLoginDialog, openLoginDialog } from "./login-dialog";

const mocks = vi.hoisted(() => ({
  extensionPresent: true,
  hasExtension: vi.fn(() => mocks.extensionPresent),
  extension: vi.fn(async () => "a".repeat(64)),
  bunker: vi.fn(async () => "b".repeat(64)),
  connectCancel: vi.fn(),
  connectPromise: null as Promise<string> | null,
  connectUri: "nostrconnect://abc?relay=wss%3A%2F%2Frelay.example.com",
  connectThrows: false,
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
    hasNip07Extension: mocks.hasExtension,
    loginWithExtension: mocks.extension,
    loginWithBunker: mocks.bunker,
    loginWithPubkeyInput: async (value: string) => {
      if (/^[0-9a-f]{64}$/.test(value.trim())) return value.trim();
      throw new LoginError("invalid");
    },
    startNostrConnect: () => {
      if (mocks.connectThrows) throw new Error("no crypto");
      return {
        uri: mocks.connectUri,
        promise: mocks.connectPromise ?? new Promise<string>(() => {}),
        cancel: mocks.connectCancel,
      };
    },
  };
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const button = (selector: string) => document.querySelector(selector) as HTMLButtonElement;
const open = (overrides: Partial<Parameters<typeof openLoginDialog>[0]> = {}) =>
  openLoginDialog({
    onPubkey: vi.fn(),
    onNosskey: vi.fn(async () => "d".repeat(64)),
    showNosskey: true,
    ...overrides,
  });

beforeEach(() => {
  setLocale("ja");
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  mocks.extensionPresent = true;
  mocks.hasExtension.mockClear();
  mocks.extension.mockClear();
  mocks.bunker.mockClear();
  mocks.connectCancel.mockClear();
  mocks.connectPromise = null;
  mocks.connectUri = "nostrconnect://abc?relay=wss%3A%2F%2Frelay.example.com";
  mocks.connectThrows = false;
});

afterEach(() => {
  closeLoginDialog();
  document.body.innerHTML = "";
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  Reflect.deleteProperty(document, "execCommand");
});

const setClipboard = (writeText: unknown) =>
  Object.defineProperty(navigator, "clipboard", {
    value: writeText === undefined ? undefined : { writeText },
    configurable: true,
  });
const setExecCommand = (impl: unknown) =>
  Object.defineProperty(document, "execCommand", { value: impl, configurable: true });
const confirmFromExtension = async (
  overrides: Partial<Parameters<typeof openLoginDialog>[0]> = {},
) => {
  open(overrides);
  button(".tentacle-login-extension").click();
  await tick();
};

describe("login dialog", () => {
  it("shows the public key input and three choices without a secret-key entry", async () => {
    open();
    open();
    await tick();
    expect(document.querySelectorAll(".tentacle-login-dialog")).toHaveLength(1);
    expect(document.querySelector(".tentacle-login-dialog")?.tagName).toBe("UI-DIALOG");
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("ログイン");
    expect(document.querySelector(".tentacle-login-description")).toBeNull();
    expect(document.body.textContent).not.toContain("ログイン方法を選んでください");
    expect(
      [...document.querySelectorAll(".tentacle-login-method button")].map((el) => [
        el.querySelector(".tentacle-login-method-label")?.textContent,
        el.getAttribute("aria-label"),
        el.querySelector(".tentacle-login-method-icon svg") !== null,
      ]),
    ).toEqual([
      ["ブラウザ拡張", "拡張機能でログイン", true],
      ["Connect", "Connectでログイン", true],
      ["Nosskey", "Nosskeyでログイン", true],
    ]);
    expect(
      [...document.querySelectorAll(".tentacle-login-method button")].map(
        (el) => document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent,
      ),
    ).toEqual([
      "ブラウザ拡張機能を使います",
      "署名アプリでQRコードを読み取るか、bunker URLを入力します",
      "Nosskeyでパスキーを使ってログインします",
    ]);
    const icons = [...document.querySelectorAll(".tentacle-login-method-icon svg")];
    expect(new Set(icons.map((el) => el.innerHTML)).size).toBe(3);
    expect(icons.every((el) => el.getAttribute("aria-hidden") === "true")).toBe(true);
    expect(
      icons.map((el) => [
        el.getAttribute("viewBox"),
        el.hasAttribute("style") || el.hasAttribute("color"),
        el.getAttribute("fill"),
        el.getAttribute("stroke"),
        el.getAttribute("stroke-width"),
        el.getAttribute("stroke-linecap"),
        el.getAttribute("stroke-linejoin"),
        [...el.querySelectorAll("*")].some(
          (child) =>
            child.hasAttribute("fill") ||
            child.hasAttribute("stroke") ||
            child.hasAttribute("stroke-width") ||
            child.hasAttribute("stroke-linecap") ||
            child.hasAttribute("stroke-linejoin") ||
            child.hasAttribute("style") ||
            child.hasAttribute("color"),
        ),
      ]),
    ).toEqual(
      Array.from({ length: 3 }, () => [
        "0 0 24 24",
        false,
        "none",
        "currentColor",
        "1.8",
        "round",
        "round",
        false,
      ]),
    );
    expect(icons.map((el) => [el.getAttribute("width"), el.getAttribute("height")])).toEqual(
      Array.from({ length: 3 }, () => ["28", "28"]),
    );
    const style = document.querySelector("style[data-tentacle-login-dialog]")?.textContent;
    expect(style).toContain(
      ".tentacle-login-method-icon { width:min(56px,100cqw); aspect-ratio:1; box-sizing:border-box; display:grid; place-items:center; border:1px solid var(--t-border,#26314a); border-radius:50%; background:var(--t-toolbtn-bg,#0f1521); color:var(--t-accent-text,#a9c6f5); }",
    );
    const pubkeyInput = document.querySelector(".tentacle-login-pubkey-input") as HTMLInputElement;
    expect(pubkeyInput.placeholder).toBe("npub or name@domain");
    expect(pubkeyInput.getAttribute("aria-label")).toBe("ユーザー情報");
    expect(document.querySelector(".tentacle-login-field")?.textContent).toBe("ユーザー情報→");
    expect(
      [...document.querySelectorAll(".tentacle-login-method-icon svg path")].map((el) =>
        el.getAttribute("d"),
      ),
    ).toContain(
      "M9.4 12h.8a1.6 1.6 0 1 1 3.2 0h1.2v2.2a1.6 1.6 0 1 0 0 3.2H9.4v-2.2a1.6 1.6 0 1 1 0-3.2Z",
    );
    expect(button(".tentacle-login-pubkey-action").textContent).toBe("→");
    expect(button(".tentacle-login-pubkey-action").getAttribute("aria-label")).toBe("ログインする");
    const separator = document.querySelector(".tentacle-login-separator") as HTMLElement;
    expect(separator.tagName).toBe("UI-SEPARATOR");
    expect(
      pubkeyInput.compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      separator.compareDocumentPosition(button(".tentacle-login-extension")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const heading = document.querySelector(".tentacle-login-methods-heading") as HTMLElement;
    expect(heading.textContent).toBe("または、ツールでログイン");
    expect(heading.parentElement?.getAttribute("role")).toBe("group");
    expect(heading.parentElement?.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(
      separator.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      heading.compareDocumentPosition(button(".tentacle-login-extension")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(style).toContain(
      ".tentacle-login-methods { display:flex; justify-content:center; align-items:start; gap:8px; }",
    );
    expect(style).toContain(
      ".tentacle-login-method { flex:1 1 0; max-width:96px; min-width:0; display:flex; justify-content:center; container-type:inline-size; }",
    );
    expect(style).toContain(
      ".tentacle-login-method button { min-width:0; width:fit-content; max-width:calc(100cqw + 6px);",
    );
    expect(style).toContain(".tentacle-login-method-label { max-width:calc(100cqw + 6px);");
    expect(document.body.textContent).not.toContain("nsec");
  });

  it("hides the Nosskey choice when told to", () => {
    open({ showNosskey: false });
    expect(document.querySelector(".tentacle-login-nosskey")).toBeNull();
    expect(
      [...document.querySelectorAll(".tentacle-login-method button")].map((el) => el.textContent),
    ).not.toContain("Nosskey");
  });

  it("hides the extension choice when no provider is injected", () => {
    mocks.extensionPresent = false;
    open();
    expect(document.querySelector(".tentacle-login-extension")).toBeNull();
    expect(
      [...document.querySelectorAll(".tentacle-login-method button")].map((el) => el.textContent),
    ).toEqual(["Connect", "Nosskey"]);
    expect(document.querySelector(".tentacle-login-methods-heading")?.textContent).toBe(
      "または、ツールでログイン",
    );
  });

  it("centers Connect alone when extension and Nosskey are both absent", () => {
    mocks.extensionPresent = false;
    open({ showNosskey: false });
    expect(
      [...document.querySelectorAll(".tentacle-login-method button")].map((el) => el.textContent),
    ).toEqual(["Connect"]);
    const style = document.querySelector("style[data-tentacle-login-dialog]")?.textContent;
    expect(style).toContain("justify-content:center");
  });

  it("adds the extension choice when the provider is injected late", async () => {
    mocks.extensionPresent = false;
    open();
    expect(document.querySelector(".tentacle-login-extension")).toBeNull();
    mocks.extensionPresent = true;
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(
      [...document.querySelectorAll(".tentacle-login-method button")].map((el) => el.textContent),
    ).toEqual(["ブラウザ拡張", "Connect", "Nosskey"]);
    const calls = mocks.hasExtension.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(mocks.hasExtension.mock.calls.length).toBe(calls);
  });

  it("stops watching for an extension after the dialog closes", async () => {
    mocks.extensionPresent = false;
    const setSpy = vi.spyOn(globalThis, "setInterval");
    const clearSpy = vi.spyOn(globalThis, "clearInterval");
    try {
      open();
      const watchId = setSpy.mock.results.at(-1)?.value;
      expect(watchId).toBeDefined();
      closeLoginDialog();
      expect(clearSpy).toHaveBeenCalledWith(watchId);
      const calls = mocks.hasExtension.mock.calls.length;
      mocks.extensionPresent = true;
      await new Promise((resolve) => setTimeout(resolve, 350));
      expect(mocks.hasExtension.mock.calls.length).toBe(calls);
      expect(document.querySelector(".tentacle-login-extension")).toBeNull();
    } finally {
      setSpy.mockRestore();
      clearSpy.mockRestore();
    }
  });

  it("inserts a late extension disabled while another login is pending", async () => {
    mocks.extensionPresent = false;
    let resolveNosskey: (pubkey: string) => void = () => {};
    const onNosskey = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveNosskey = resolve;
        }),
    );
    open({ onNosskey });
    button(".tentacle-login-nosskey").click();
    mocks.extensionPresent = true;
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(button(".tentacle-login-extension").disabled).toBe(true);
    resolveNosskey("d".repeat(64));
    await tick();
    expect(document.querySelector(".tentacle-login-dialog")).not.toBeNull();
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("ログイン");
    button(".tentacle-login-confirm-cancel").click();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("confirms the public key from the extension before returning it", async () => {
    const onPubkey = vi.fn(() => {
      expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
    });
    open({ onPubkey });
    await tick();
    button(".tentacle-login-extension").click();
    await tick();
    expect(onPubkey).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("ログイン");
    expect(document.querySelector(".tentacle-login-confirm-npub")?.textContent).toBe(
      shortNpub("a".repeat(64)),
    );
    expect((document.querySelector(".tentacle-login-confirm-key") as HTMLElement).style.color).toBe(
      "rgb(170, 170, 170)",
    );
    expect(document.querySelector(".tentacle-login-confirm-key svg")?.getAttribute("width")).toBe(
      "14",
    );
    expect(document.querySelector(".tentacle-login-confirm-guide")?.textContent).toBe(
      "このユーザーの公開鍵でログインします",
    );
    expect(document.querySelector(".tentacle-login-confirm-scope")?.textContent).toBe(
      "このページは公開鍵のみを利用し、読み取り専用で動作します。ユーザーがフォローしている人や接続リレーを読み取るだけで、ユーザーとして投稿やリアクション、プロフィール編集などの書き込みはできません。",
    );
    expect(button(".tentacle-login-confirm-cancel").textContent).toBe("キャンセル");
    expect(button(".tentacle-login-confirm-action").textContent).toBe("ログインする");
    expect(document.activeElement).toBe(button(".tentacle-login-confirm-cancel"));
    expect(document.querySelector(".tentacle-login-card")?.getAttribute("aria-describedby")).toBe(
      "tentacle-login-confirm-guide tentacle-login-confirm-npub tentacle-login-confirm-scope",
    );
    const confirmAction = button(".tentacle-login-confirm-action");
    confirmAction.click();
    confirmAction.click();
    expect(onPubkey).toHaveBeenCalledTimes(1);
    expect(onPubkey).toHaveBeenCalledWith("a".repeat(64));
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("discards the public key when confirmation is cancelled", async () => {
    const onPubkey = vi.fn();
    open({ onPubkey });
    button(".tentacle-login-extension").click();
    await tick();
    button(".tentacle-login-confirm-cancel").click();
    expect(onPubkey).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("discards the public key when the confirmation is closed externally", async () => {
    const onPubkey = vi.fn();
    open({ onPubkey });
    button(".tentacle-login-extension").click();
    await tick();
    closeLoginDialog();
    expect(onPubkey).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("confirms the public key from Connect before returning it", async () => {
    const onPubkey = vi.fn();
    mocks.connectPromise = Promise.resolve("e".repeat(64));
    open({ onPubkey });
    button(".tentacle-login-connect").click();
    await tick();
    expect(onPubkey).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-confirm-npub")?.textContent).toBe(
      shortNpub("e".repeat(64)),
    );
    button(".tentacle-login-confirm-action").click();
    expect(onPubkey).toHaveBeenCalledWith("e".repeat(64));
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("shows the Connect QR code and cancels on back", async () => {
    open();
    button(".tentacle-login-connect").click();
    await tick();
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("Connectでログイン");
    const qr = document.querySelector(".tentacle-login-qr svg") as SVGSVGElement;
    expect(qr).not.toBeNull();
    expect(qr.getAttribute("width")).toBe("220");
    expect(qr.getAttribute("height")).toBe("220");
    const viewBox = qr.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    const modules = [
      ...(qr.querySelector("path")?.getAttribute("d") ?? "").matchAll(/M(\d+) (\d+)/g),
    ];
    const count = Math.max(...modules.flatMap((m) => [Number(m[1]), Number(m[2])])) + 1;
    expect(viewBox).toEqual([-4, -4, count + 8, count + 8]);
    expect(qr.querySelector("rect")?.getAttribute("x")).toBe("-4");
    expect(qr.querySelector("rect")?.getAttribute("y")).toBe("-4");
    expect(qr.querySelector("rect")?.getAttribute("width")).toBe(String(count + 8));
    expect(qr.querySelector("rect")?.getAttribute("height")).toBe(String(count + 8));
    expect((document.querySelector(".tentacle-login-qr") as HTMLElement).hidden).toBe(false);
    const style = document.querySelector("style[data-tentacle-login-dialog]")?.textContent;
    expect(style).toContain(
      ".tentacle-login-qr { align-self:center; width:min(220px,100%); aspect-ratio:1;",
    );
    expect(style).toContain(
      ".tentacle-login-qr svg { display:block; width:100%; height:auto; aspect-ratio:1; }",
    );
    expect(style).not.toContain(
      ".tentacle-login-qr { align-self:center; width:min(220px,100%); aspect-ratio:1; padding:",
    );
    expect(style).toContain(".tentacle-login-status { overflow-wrap:anywhere;");
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe(
      "接続を待っています",
    );
    button(".tentacle-login-connect-back").click();
    expect(mocks.connectCancel).toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("ログイン");
  });

  it("shows an error and retry when Connect cannot start, then recovers", async () => {
    mocks.connectThrows = true;
    open();
    button(".tentacle-login-connect").click();
    await tick();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe(
      "ログインできませんでした",
    );
    expect((document.querySelector(".tentacle-login-qr") as HTMLElement).hidden).toBe(true);
    expect(button(".tentacle-login-copy-uri").parentElement?.hasAttribute("hidden")).toBe(true);
    expect(button(".tentacle-login-connect-retry").parentElement?.hasAttribute("hidden")).toBe(
      false,
    );
    mocks.connectThrows = false;
    button(".tentacle-login-connect-retry").click();
    await tick();
    expect(document.querySelector(".tentacle-login-qr svg")).not.toBeNull();
    expect(button(".tentacle-login-copy-uri").parentElement?.hasAttribute("hidden")).toBe(false);
  });

  it("cancels Connect when the QR code cannot be drawn", async () => {
    mocks.connectUri = `nostrconnect://${"a".repeat(4000)}`;
    open();
    button(".tentacle-login-connect").click();
    await tick();
    expect(mocks.connectCancel).toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe(
      "ログインできませんでした",
    );
    expect((document.querySelector(".tentacle-login-qr") as HTMLElement).hidden).toBe(true);
  });

  it("hides the QR code and copy button when Connect fails", async () => {
    mocks.connectPromise = Promise.reject(new Error("aborted"));
    open();
    button(".tentacle-login-connect").click();
    await tick();
    expect((document.querySelector(".tentacle-login-qr") as HTMLElement).hidden).toBe(true);
    expect(button(".tentacle-login-copy-uri").parentElement?.hasAttribute("hidden")).toBe(true);
    expect(button(".tentacle-login-connect-retry").parentElement?.hasAttribute("hidden")).toBe(
      false,
    );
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
    expect(onPubkey).not.toHaveBeenCalled();
    button(".tentacle-login-confirm-action").click();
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
    const input = document.querySelector(".tentacle-login-pubkey-input") as HTMLInputElement;
    input.value = "nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq";
    button(".tentacle-login-pubkey-action").click();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toContain(
      "秘密鍵は入力できません",
    );
    expect(onPubkey).not.toHaveBeenCalled();
    input.value = "c".repeat(64);
    button(".tentacle-login-pubkey-action").click();
    await tick();
    expect(onPubkey).not.toHaveBeenCalled();
    button(".tentacle-login-confirm-action").click();
    expect(onPubkey).toHaveBeenCalledWith("c".repeat(64));
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("disables choices while Nosskey is pending and confirms on success", async () => {
    let resolveLogin: (pubkey: string) => void = () => {};
    const onPubkey = vi.fn();
    const onNosskey = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveLogin = resolve;
        }),
    );
    open({ onPubkey, onNosskey });
    button(".tentacle-login-nosskey").click();
    expect(button(".tentacle-login-extension").disabled).toBe(true);
    expect(button(".tentacle-login-nosskey").disabled).toBe(true);
    expect(button(".tentacle-login-confirm-copy").disabled).toBe(true);
    expect(
      (document.querySelector(".tentacle-login-pubkey-input") as HTMLInputElement).disabled,
    ).toBe(true);
    expect(document.querySelector(".tentacle-login-dialog")?.getAttribute("dismissible")).toBe(
      "false",
    );
    expect(document.querySelector(".tentacle-login-status")?.textContent).toContain(
      "Nosskeyの画面で許可してください",
    );
    button(".tentacle-login-close").click();
    (document.querySelector(".tentacle-login-backdrop") as HTMLElement).click();
    await tick();
    expect(document.querySelector(".tentacle-login-dialog")).not.toBeNull();
    resolveLogin("d".repeat(64));
    await tick();
    expect(onPubkey).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-dialog")).not.toBeNull();
    expect(document.querySelector(".tentacle-login-confirm-npub")?.textContent).toBe(
      shortNpub("d".repeat(64)),
    );
    expect(button(".tentacle-login-confirm-copy").disabled).toBe(false);
    button(".tentacle-login-confirm-action").click();
    expect(onPubkey).toHaveBeenCalledWith("d".repeat(64));
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("lets Escape discard a Nosskey confirmation without saving", async () => {
    const onPubkey = vi.fn();
    open({ onPubkey });
    await tick();
    button(".tentacle-login-nosskey").click();
    await tick();
    expect(
      document.querySelector(".tentacle-login-dialog")?.getAttribute("dismissible"),
    ).toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(onPubkey).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("shows a nosskey.app link for NO_KEY and lets the user retry", async () => {
    const onNosskey = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new NosskeyIframeError("NO_KEY", "no key"))
      .mockResolvedValueOnce("d".repeat(64));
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
    expect(document.querySelector(".tentacle-login-dialog")).not.toBeNull();
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("ログイン");
    button(".tentacle-login-confirm-cancel").click();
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
      "--t-toolbtn-bg": "#e8eef0",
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

  it("copies the full npub from the confirmation without consuming it", async () => {
    const onPubkey = vi.fn();
    const writeText = vi.fn(async () => {});
    setClipboard(writeText);
    await confirmFromExtension({ onPubkey });
    const copy = button(".tentacle-login-confirm-copy");
    expect(copy.getAttribute("aria-label")).toBe("公開鍵をコピー");
    expect(copy.type).toBe("button");
    expect(copy.parentElement?.tagName).toBe("UI-BUTTON");
    const identity = document.querySelector(".tentacle-login-confirm-identity") as HTMLElement;
    expect([...identity.children].map((el) => el.className || el.tagName)).toEqual([
      "tentacle-login-confirm-key",
      "tentacle-login-confirm-npub",
      "UI-BUTTON",
    ]);
    const icon = copy.querySelector("svg") as SVGSVGElement;
    expect(icon.getAttribute("width")).toBe("16");
    expect(icon.getAttribute("height")).toBe("16");
    expect(icon.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.getAttribute("fill")).toBe("none");
    expect(icon.getAttribute("stroke")).toBe("currentColor");
    expect(icon.getAttribute("stroke-width")).toBe("1.8");
    expect(icon.getAttribute("stroke-linecap")).toBe("round");
    expect(icon.getAttribute("stroke-linejoin")).toBe("round");
    expect([...icon.children].map((el) => el.tagName)).toEqual(["rect", "path"]);
    const style = document.querySelector("style[data-tentacle-login-dialog]")?.textContent;
    expect(style).toContain(
      ".tentacle-login-confirm-copy { flex:none; width:32px; height:32px; margin:-6px 0 -6px -3px;",
    );
    expect(style).toContain(
      ".tentacle-login-confirm-copy:hover:not(:disabled) { background:var(--t-toolbtn-bg,#0f1521); }",
    );
    expect(style).toContain(
      ".tentacle-login-confirm-copy:disabled { opacity:.55; cursor:default; }",
    );
    expect(style).toContain(
      ".tentacle-login-copy-fallback { position:fixed; left:0; top:0; width:1px; height:1px; opacity:0; pointer-events:none; }",
    );
    vi.useFakeTimers();
    copy.click();
    await Promise.resolve();
    await Promise.resolve();
    const npub = npubEncode("a".repeat(64));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(npub);
    expect(npub).toHaveLength(63);
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe("");
    expect(copy.getAttribute("aria-label")).toBe("コピーしました");
    expect(
      [...(copy.querySelector("svg") as SVGSVGElement).children].map((el) => el.tagName),
    ).toEqual(["path"]);
    vi.advanceTimersByTime(COPY_CHECK_MS);
    vi.useRealTimers();
    expect(copy.getAttribute("aria-label")).toBe("公開鍵をコピー");
    expect(
      [...(copy.querySelector("svg") as SVGSVGElement).children].map((el) => el.tagName),
    ).toEqual(["rect", "path"]);
    expect(document.body.textContent).not.toContain(npub);
    expect(onPubkey).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-dialog")).not.toBeNull();
    button(".tentacle-login-confirm-action").click();
    expect(onPubkey).toHaveBeenCalledWith("a".repeat(64));
  });

  it("does not copy before a public key is pending", async () => {
    const writeText = vi.fn(async () => {});
    setClipboard(writeText);
    open();
    button(".tentacle-login-confirm-copy").click();
    await tick();
    expect(writeText).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe("");
  });

  it("falls back to execCommand when the clipboard API is unavailable", async () => {
    const seen: unknown[] = [];
    setClipboard(undefined);
    setExecCommand(
      vi.fn((command: string) => {
        const area = document.querySelector("textarea") as HTMLTextAreaElement;
        seen.push(
          command,
          area.value,
          area.className,
          area.hasAttribute("readonly"),
          area.selectionStart,
          area.selectionEnd,
          area.parentElement?.className,
        );
        return true;
      }),
    );
    await confirmFromExtension();
    const copy = button(".tentacle-login-confirm-copy");
    copy.click();
    await tick();
    const npub = npubEncode("a".repeat(64));
    expect(seen).toEqual([
      "copy",
      npub,
      "tentacle-login-copy-fallback",
      true,
      0,
      npub.length,
      "tentacle-login-card",
    ]);
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe("");
    expect(copy.getAttribute("aria-label")).toBe("コピーしました");
    expect(document.activeElement).toBe(copy);
  });

  it("falls back when writeText is missing and reports failure without the npub", async () => {
    const onPubkey = vi.fn();
    setClipboard("not-a-function");
    setExecCommand(vi.fn(() => false));
    await confirmFromExtension({ onPubkey });
    button(".tentacle-login-confirm-copy").click();
    await tick();
    const status = document.querySelector(".tentacle-login-status")?.textContent;
    expect(status).toBe("コピーできませんでした");
    expect(status).not.toContain(npubEncode("a".repeat(64)));
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.querySelector(".tentacle-login-dialog")).not.toBeNull();
    button(".tentacle-login-confirm-action").click();
    expect(onPubkey).toHaveBeenCalledWith("a".repeat(64));
  });

  it("reports failure when the clipboard rejects and the fallback throws", async () => {
    setClipboard(
      vi.fn(async () => {
        throw new Error("denied");
      }),
    );
    setExecCommand(
      vi.fn(() => {
        throw new Error("unsupported");
      }),
    );
    await confirmFromExtension();
    const copy = button(".tentacle-login-confirm-copy");
    copy.click();
    await tick();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe(
      "コピーできませんでした",
    );
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(copy);
    expect(document.querySelector(".tentacle-login-dialog")).not.toBeNull();
  });

  it("reports failure instead of copying an unencodable public key", async () => {
    const writeText = vi.fn(async () => {});
    setClipboard(writeText);
    mocks.extension.mockResolvedValueOnce("not-hex");
    await confirmFromExtension();
    button(".tentacle-login-confirm-copy").click();
    await tick();
    expect(writeText).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe(
      "コピーできませんでした",
    );
    button(".tentacle-login-confirm-cancel").click();
  });

  it("does not report a copy that finishes after the confirmation is cancelled", async () => {
    let resolveCopy: () => void = () => {};
    setClipboard(
      vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveCopy = resolve;
          }),
      ),
    );
    await confirmFromExtension();
    const status = document.querySelector(".tentacle-login-status") as HTMLElement;
    button(".tentacle-login-confirm-copy").click();
    button(".tentacle-login-confirm-cancel").click();
    resolveCopy();
    await tick();
    expect(status.textContent).toBe("");
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("does not fall back after the confirmation is cancelled", async () => {
    let rejectCopy: (error: Error) => void = () => {};
    const execCommand = vi.fn(() => true);
    setClipboard(
      vi.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectCopy = reject;
          }),
      ),
    );
    setExecCommand(execCommand);
    await confirmFromExtension();
    const status = document.querySelector(".tentacle-login-status") as HTMLElement;
    button(".tentacle-login-confirm-copy").click();
    button(".tentacle-login-confirm-cancel").click();
    rejectCopy(new Error("denied"));
    await tick();
    expect(execCommand).not.toHaveBeenCalled();
    expect(status.textContent).toBe("");
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("shows English choices when the locale is English", async () => {
    setLocale("en");
    open();
    expect(button(".tentacle-login-extension").textContent).toBe("Browser extension");
    expect(button(".tentacle-login-connect").textContent).toBe("Connect");
    expect(button(".tentacle-login-pubkey-action").textContent).toBe("→");
    expect(button(".tentacle-login-pubkey-action").getAttribute("aria-label")).toBe("Log in");
    expect(document.querySelector(".tentacle-login-pubkey-input")?.getAttribute("aria-label")).toBe(
      "User info",
    );
    expect(button(".tentacle-login-nosskey").textContent).toBe("Nosskey");
    expect(button(".tentacle-login-extension").getAttribute("aria-label")).toBe(
      "Log in with an extension",
    );
    expect(document.querySelector(".tentacle-login-description")).toBeNull();
    expect(document.querySelector(".tentacle-login-methods-heading")?.textContent).toBe(
      "Or log in with a tool",
    );
    button(".tentacle-login-extension").click();
    await tick();
    expect(document.querySelector(".tentacle-login-title")?.textContent).toBe("Login");
    expect(document.body.textContent).toContain("You will log in with this user's public key");
    expect(document.body.textContent).toContain(
      "This page uses only the public key and works in read-only mode. It only reads who the user follows and their connected relays; it cannot write as the user, such as posting, reacting, or editing their profile.",
    );
    expect(button(".tentacle-login-confirm-cancel").textContent).toBe("Cancel");
    expect(button(".tentacle-login-confirm-action").textContent).toBe("Log in");
    expect(button(".tentacle-login-confirm-copy").getAttribute("aria-label")).toBe(
      "Copy the public key",
    );
    button(".tentacle-login-confirm-cancel").click();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });

  it("reports copy results in English", async () => {
    setLocale("en");
    const writeText = vi
      .fn<() => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("denied"));
    setClipboard(writeText);
    setExecCommand(vi.fn(() => false));
    await confirmFromExtension();
    const copy = button(".tentacle-login-confirm-copy");
    copy.click();
    await tick();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe("");
    expect(copy.getAttribute("aria-label")).toBe("Copied");
    copy.click();
    await tick();
    expect(document.querySelector(".tentacle-login-status")?.textContent).toBe("Could not copy");
    expect(copy.getAttribute("aria-label")).toBe("Copy the public key");
    button(".tentacle-login-confirm-cancel").click();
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
    expect(getComputedStyle(backdrop).cursor).not.toBe("pointer");
    backdrop.click();
    await tick();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
    open();
    await tick();
    const backdrop2 = document.querySelector(".tentacle-login-backdrop") as HTMLElement;
    backdrop2.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, clientX: 5, clientY: 5 }),
    );
    backdrop2.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: 5, clientY: 5 }),
    );
    backdrop2.click();
    await tick();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
    open();
    await tick();
    button(".tentacle-login-close").click();
    await tick();
    expect(document.querySelector(".tentacle-login-dialog")).toBeNull();
  });
});
