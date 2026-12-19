// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => {
  class NosskeyIframeError extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  class NosskeyIframeClient {
    static instances: NosskeyIframeClient[] = [];
    static readyImpl: () => Promise<void> = async () => {};
    static pubkeyImpl: () => Promise<string> = async () => "a".repeat(64);
    iframe = document.createElement("iframe");
    destroy = vi.fn();
    ready = vi.fn(() => NosskeyIframeClient.readyImpl());
    getPublicKey = vi.fn(() => NosskeyIframeClient.pubkeyImpl());
    constructor(readonly options: Record<string, unknown>) {
      NosskeyIframeClient.instances.push(this);
      (options.container as HTMLElement).appendChild(this.iframe);
      this.iframe.style.display = "none";
    }
  }
  return { NosskeyIframeClient, NosskeyIframeError };
});

vi.mock("nosskey-iframe", () => mock);

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.resetModules();
  mock.NosskeyIframeClient.instances = [];
  mock.NosskeyIframeClient.readyImpl = async () => {};
  mock.NosskeyIframeClient.pubkeyImpl = async () => "a".repeat(64);
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Nosskey login", () => {
  it("creates one lazy client and reuses it after a successful login", async () => {
    const { destroyNosskey, loginWithNosskey } = await import("./nosskey");
    expect(mock.NosskeyIframeClient.instances).toHaveLength(0);

    await expect(loginWithNosskey("ja")).resolves.toMatchObject({ pubkey: "a".repeat(64) });
    await expect(loginWithNosskey("en")).resolves.toMatchObject({ pubkey: "a".repeat(64) });

    expect(mock.NosskeyIframeClient.instances).toHaveLength(1);
    const client = mock.NosskeyIframeClient.instances[0];
    expect(client.options).toMatchObject({
      iframeUrl: "https://nosskey.app/#/iframe",
      theme: "neutral-dark",
      lang: "ja",
    });
    expect(client.ready).toHaveBeenCalledTimes(1);
    expect(client.getPublicKey).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".tentacle-nosskey-overlay")).not.toBeNull();

    destroyNosskey();
    expect(client.destroy).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".tentacle-nosskey-overlay")).toBeNull();
  });

  it("keeps a failed client so a later click can retry with the same iframe", async () => {
    const { loginWithNosskey } = await import("./nosskey");
    mock.NosskeyIframeClient.pubkeyImpl = async () => {
      throw new mock.NosskeyIframeError("NO_KEY", "no key");
    };
    await expect(loginWithNosskey("ja")).rejects.toMatchObject({ code: "NO_KEY" });
    expect(mock.NosskeyIframeClient.instances[0].destroy).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-nosskey-overlay")).not.toBeNull();

    mock.NosskeyIframeClient.pubkeyImpl = async () => "b".repeat(64);
    await expect(loginWithNosskey("ja")).resolves.toMatchObject({ pubkey: "b".repeat(64) });
    expect(mock.NosskeyIframeClient.instances).toHaveLength(1);
  });

  it("rejects an invalid public key and keeps the client", async () => {
    const { loginWithNosskey } = await import("./nosskey");
    mock.NosskeyIframeClient.pubkeyImpl = async () => "not-a-pubkey";
    await expect(loginWithNosskey("en")).rejects.toThrow("invalid public key");
    expect(mock.NosskeyIframeClient.instances[0].destroy).not.toHaveBeenCalled();
  });

  it("shows the iframe while a request is pending and after login, and hides it on release", async () => {
    const { loginWithNosskey, releaseNosskey } = await import("./nosskey");
    let resolvePubkey: (value: string) => void = () => {};
    mock.NosskeyIframeClient.pubkeyImpl = () =>
      new Promise<string>((resolve) => (resolvePubkey = resolve));
    const pending = loginWithNosskey("ja");
    await tick();
    const client = mock.NosskeyIframeClient.instances[0];
    client.iframe.style.display = "block";
    await tick();
    expect(client.destroy).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-nosskey-overlay")?.classList.contains("visible")).toBe(
      true,
    );

    resolvePubkey("c".repeat(64));
    await expect(pending).resolves.toMatchObject({ pubkey: "c".repeat(64) });
    client.iframe.style.display = "none";
    await tick();
    client.iframe.style.display = "block";
    await tick();
    expect(client.destroy).not.toHaveBeenCalled();

    releaseNosskey();
    expect(client.destroy).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-nosskey-overlay")?.classList.contains("visible")).toBe(
      false,
    );

    mock.NosskeyIframeClient.pubkeyImpl = async () => {
      throw new mock.NosskeyIframeError("USER_REJECTED", "rejected");
    };
    await expect(loginWithNosskey("ja")).rejects.toMatchObject({ code: "USER_REJECTED" });
    expect(mock.NosskeyIframeClient.instances).toHaveLength(1);
    expect(client.destroy).not.toHaveBeenCalled();
  });

  it("hides an iframe that opens by itself before any login succeeds", async () => {
    const { loginWithNosskey } = await import("./nosskey");
    let rejectPubkey: (error: Error) => void = () => {};
    mock.NosskeyIframeClient.pubkeyImpl = () =>
      new Promise<string>((_resolve, reject) => (rejectPubkey = reject));
    const pending = loginWithNosskey("ja");
    await tick();
    const client = mock.NosskeyIframeClient.instances[0];
    rejectPubkey(new mock.NosskeyIframeError("NO_KEY", "no key"));
    await expect(pending).rejects.toMatchObject({ code: "NO_KEY" });
    client.iframe.style.display = "block";
    await tick();
    expect(client.destroy).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-nosskey-overlay")?.classList.contains("visible")).toBe(
      false,
    );
    expect(getComputedStyle(client.iframe).visibility).toBe("hidden");
  });

  it("times out a client that never becomes ready and cleans it up", async () => {
    vi.useFakeTimers();
    const { loginWithNosskey } = await import("./nosskey");
    mock.NosskeyIframeClient.readyImpl = () => new Promise<void>(() => {});
    const pending = loginWithNosskey("ja");
    const assertion = expect(pending).rejects.toThrow("Nosskey iframe did not load");
    await vi.advanceTimersByTimeAsync(15000);
    await assertion;
    expect(mock.NosskeyIframeClient.instances[0].destroy).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".tentacle-nosskey-overlay")).toBeNull();

    vi.useRealTimers();
    mock.NosskeyIframeClient.readyImpl = async () => {};
    await expect(loginWithNosskey("ja")).resolves.toMatchObject({ pubkey: "a".repeat(64) });
    expect(mock.NosskeyIframeClient.instances).toHaveLength(2);
  });

  it("classifies errors for the chooser", async () => {
    const { nosskeyErrorKind } = await import("./nosskey");
    expect(nosskeyErrorKind(new mock.NosskeyIframeError("NO_KEY", ""))).toBe("no-key");
    expect(nosskeyErrorKind(new mock.NosskeyIframeError("USER_REJECTED", ""))).toBe("rejected");
    expect(nosskeyErrorKind(new mock.NosskeyIframeError("RATE_LIMITED", ""))).toBe("rate-limited");
    expect(nosskeyErrorKind(new mock.NosskeyIframeError("INTERNAL", ""))).toBe("failed");
    expect(nosskeyErrorKind(new Error("Nosskey iframe request timed out after 60000ms"))).toBe(
      "timeout",
    );
    expect(nosskeyErrorKind(new Error("Nosskey iframe did not load"))).toBe("timeout");
    expect(nosskeyErrorKind("broken")).toBe("failed");
  });
});
