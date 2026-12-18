// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installJsdomStubs } from "./viewer/test-stubs";
import { hostInternal } from "./host/host";
import { defineOfficialHost } from "./host/official";

installJsdomStubs();
window.matchMedia = (q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as MediaQueryList;
vi.mock("./pwa", () => ({ registerServiceWorker: vi.fn() }));
vi.mock("nostr-login", () => ({
  init: vi.fn(async () => {}),
  launch: vi.fn(async () => {}),
  logout: vi.fn(async () => {}),
}));

type HostEl = HTMLElement & {
  clearLocalData?: unknown;
  applyPubkey?: unknown;
};

const host = () => document.querySelector("tentacle-host") as HostEl;
const viewerPubkey = () =>
  host()?.shadowRoot?.querySelector("tentacle-viewer")?.getAttribute("pubkey") ?? null;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { nostr?: unknown }).nostr;
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

describe("official page saved pubkey migration", () => {
  it("keeps the new saved key and deletes the legacy key so logout cannot revive it", async () => {
    const current = "a".repeat(64);
    const legacy = "b".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", current);
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, pubkey: legacy }),
    );
    document.body.innerHTML = "<tentacle-host></tentacle-host>";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await import("./main");
    await settle();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    expect(viewerPubkey()).toBe(current);
    expect(localStorage.getItem("tentacle-pubkey")).toBe(current);
    expect(JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}")).toEqual({
      relays: [],
      positions: {},
    });
    localStorage.removeItem("tentacle-pubkey");
    expect(localStorage.getItem("tentacle-settings")).not.toContain(legacy);
  });

  it("does not revive a pending login key after clearLocalData", async () => {
    const pk = "c".repeat(64);
    let release: (v: string) => void = () => {};
    (window as unknown as { nostr: unknown }).nostr = {
      getPublicKey: () => new Promise<string>((resolve) => (release = resolve)),
    };
    document.body.innerHTML = "<tentacle-host></tentacle-host>";
    await settle();
    document.dispatchEvent(new CustomEvent("nlAuth", { detail: { type: "login" } }));
    expect(host().clearLocalData).toBeUndefined();
    expect(host().applyPubkey).toBeUndefined();
    await hostInternal(host() as never)?.clearLocalData();
    release(pk);
    await settle();
    expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
    expect(viewerPubkey()).toBeNull();
  });

  it("warns when the login key cannot be saved or deleted, and still applies it", async () => {
    const pk = "d".repeat(64);
    (window as unknown as { nostr: unknown }).nostr = {
      getPublicKey: () => Promise.resolve(pk),
    };
    document.body.innerHTML = "<tentacle-host></tentacle-host>";
    await settle();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      document.dispatchEvent(new CustomEvent("nlAuth", { detail: { type: "login" } }));
      await settle();
      expect(viewerPubkey()).toBe(pk);
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to save the login key",
        expect.objectContaining({ message: "quota" }),
      );
    } finally {
      setItem.mockRestore();
    }
    const removeItem = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("denied");
    });
    try {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "tentacle-pubkey",
          oldValue: pk,
          newValue: null,
        }),
      );
      expect(viewerPubkey()).toBeNull();
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to delete the saved login key",
        expect.objectContaining({ message: "denied" }),
      );
    } finally {
      removeItem.mockRestore();
      warn.mockRestore();
    }
  });

  it("warns and still uses the legacy key when migration cannot be saved", async () => {
    const legacy = "e".repeat(64);
    localStorage.clear();
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, pubkey: legacy }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      document.body.innerHTML = "<tentacle-host></tentacle-host>";
      await settle();
      expect(viewerPubkey()).toBe(legacy);
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to save the login key",
        expect.objectContaining({ message: "quota" }),
      );
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to save settings",
        expect.objectContaining({ message: "quota" }),
      );
    } finally {
      setItem.mockRestore();
      warn.mockRestore();
    }
  });

  it("uses the saved key when the saved settings cannot be read", async () => {
    const current = "f".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", current);
    localStorage.setItem("tentacle-settings", "{broken");
    document.body.innerHTML = "<tentacle-host></tentacle-host>";
    vi.resetModules();
    await import("./main");
    await settle();
    expect(viewerPubkey()).toBe(current);
  });

  it("uses the legacy key when the saved key cannot be read", async () => {
    const legacy = "1".repeat(64);
    localStorage.clear();
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, pubkey: legacy }),
    );
    document.body.innerHTML = "<tentacle-host></tentacle-host>";
    const getItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === "tentacle-pubkey") throw new Error("denied");
      return getItem.call(this, key);
    });
    vi.resetModules();
    await import("./main");
    await settle();
    expect(viewerPubkey()).toBe(legacy);
  });
});

describe("official page query import", () => {
  it("imports settings once, saves them, and strips recognized parameters", async () => {
    localStorage.clear();
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({
        relays: [{ url: "wss://old.example.com", on: true }],
        positions: {},
        theme: "dark",
      }),
    );
    window.history.replaceState(
      null,
      "",
      "/?relays=wss%3A%2F%2Frelay.example.com&feed=buzz&theme=light&lang=en&other=1#part",
    );
    document.body.innerHTML = "<tentacle-host-query></tentacle-host-query>";
    defineOfficialHost("tentacle-host-query");
    await settle();
    const el = document.querySelector("tentacle-host-query") as HTMLElement;
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(el.getAttribute("lang")).toBe("en");
    expect(viewer.getAttribute("feed")).toBe("buzz");
    expect(viewer.getAttribute("theme")).toBe("light");
    expect(viewer.getAttribute("lang")).toBe("en");
    expect(JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}")).toEqual({
      relays: [{ url: "wss://relay.example.com", on: true }],
      positions: {},
      feed: "buzz",
      theme: "light",
    });
    expect(window.location.search).toBe("?other=1");
    expect(window.location.hash).toBe("#part");
  });
  it("strips after saving and does not save again on reconnect", async () => {
    localStorage.clear();
    window.history.replaceState(null, "", "/?theme=dark");
    const order: string[] = [];
    const setItem = Storage.prototype.setItem;
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === "tentacle-settings") order.push("save");
      return setItem.call(this, key, value);
    });
    const replaceSpy = vi
      .spyOn(window.history, "replaceState")
      .mockImplementation((...args: Parameters<History["replaceState"]>) => {
        order.push("strip");
        return History.prototype.replaceState.apply(window.history, args);
      });
    try {
      document.body.innerHTML = "<tentacle-host-query2></tentacle-host-query2>";
      defineOfficialHost("tentacle-host-query2");
      await settle();
      expect(order).toEqual(["save", "strip"]);
      const el = document.querySelector("tentacle-host-query2") as HTMLElement;
      el.remove();
      localStorage.removeItem("tentacle-settings");
      document.body.appendChild(el);
      await settle();
      expect(localStorage.getItem("tentacle-settings")).toBeNull();
    } finally {
      setSpy.mockRestore();
      replaceSpy.mockRestore();
    }
  });
  it("keeps recognized parameters in the URL when saving the import fails", async () => {
    localStorage.clear();
    window.history.replaceState(null, "", "/?theme=dark&other=1");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = Storage.prototype.setItem;
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === "tentacle-settings") throw new Error("quota");
      return setItem.call(this, key, value);
    });
    try {
      document.body.innerHTML = "<tentacle-host-query3></tentacle-host-query3>";
      defineOfficialHost("tentacle-host-query3");
      await settle();
      const el = document.querySelector("tentacle-host-query3") as HTMLElement;
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("theme")).toBe("dark");
      expect(window.location.search).toBe("?theme=dark&other=1");
    } finally {
      setSpy.mockRestore();
      warn.mockRestore();
    }
  });
});
