// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

const defined = vi.hoisted(() => ({ flavor: null as unknown }));

vi.mock("./pwa", () => ({ registerServiceWorker: vi.fn() }));
vi.mock("./viewer/browser-flavor", () => ({
  browserFlavor: { createPool: vi.fn(), hosted: false, hasStorage: false },
}));
vi.mock("./viewer/viewer", () => ({
  defineViewer: (flavor: unknown) => {
    defined.flavor = flavor;
  },
}));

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
    document.body.innerHTML = "<tentacle-viewer></tentacle-viewer>";
    await import("./main");
    expect(document.querySelector("tentacle-viewer")?.getAttribute("pubkey")).toBe(current);
    expect(localStorage.getItem("tentacle-pubkey")).toBe(current);
    expect(JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}")).toEqual({
      relays: [],
      positions: {},
    });
    localStorage.removeItem("tentacle-pubkey");
    expect(localStorage.getItem("tentacle-settings")).not.toContain(legacy);
    expect(defined.flavor).not.toBeNull();
  });

  it("does not revive a pending login key after clearLocalData", async () => {
    const pk = "c".repeat(64);
    let release: (v: string) => void = () => {};
    (window as unknown as { nostr: unknown }).nostr = {
      getPublicKey: () => new Promise<string>((resolve) => (release = resolve)),
    };
    document.dispatchEvent(new CustomEvent("nlAuth", { detail: { type: "login" } }));
    const flavor = defined.flavor as { onClearLocalData: () => void };
    flavor.onClearLocalData();
    release(pk);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
    expect(document.querySelector("tentacle-viewer")?.getAttribute("pubkey")).toBeNull();
  });

  it("warns when the login key cannot be saved or deleted, and still applies it", async () => {
    const pk = "d".repeat(64);
    (window as unknown as { nostr: unknown }).nostr = {
      getPublicKey: () => Promise.resolve(pk),
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      document.dispatchEvent(new CustomEvent("nlAuth", { detail: { type: "login" } }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.querySelector("tentacle-viewer")?.getAttribute("pubkey")).toBe(pk);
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
      const flavor = defined.flavor as { login: { logout: () => void } };
      flavor.login.logout();
      expect(document.querySelector("tentacle-viewer")?.getAttribute("pubkey")).toBeNull();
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
    document.body.innerHTML = "<tentacle-viewer></tentacle-viewer>";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      vi.resetModules();
      await import("./main");
      expect(document.querySelector("tentacle-viewer")?.getAttribute("pubkey")).toBe(legacy);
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
});
