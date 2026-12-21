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
class FakeWS {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {}
  send() {}
  close() {
    this.readyState = 3;
  }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
const authMocks = vi.hoisted(() => ({
  init: vi.fn(async () => {}),
  launch: vi.fn(async () => {}),
  loginWithNosskey: vi.fn(async () => ({ pubkey: "9".repeat(64), attempt: 1 })),
  releaseNosskey: vi.fn(),
  destroyNosskey: vi.fn(),
}));
vi.mock("nostr-login", () => ({
  init: authMocks.init,
  launch: authMocks.launch,
  logout: vi.fn(async () => {}),
}));
vi.mock("./host/nosskey", () => ({
  loginWithNosskey: authMocks.loginWithNosskey,
  releaseNosskey: authMocks.releaseNosskey,
  destroyNosskey: authMocks.destroyNosskey,
  nosskeyErrorKind: () => "failed",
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
  authMocks.launch.mockClear();
  authMocks.loginWithNosskey.mockClear();
  authMocks.releaseNosskey.mockClear();
  authMocks.destroyNosskey.mockClear();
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
    release({ pubkey: pk, attempt: 1 });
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

describe("official page login choices", () => {
  const openChooser = async (tag: string) => {
    document.documentElement.lang = "ja";
    localStorage.clear();
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, feed: "follow" }),
    );
    document.body.innerHTML = "<" + tag + "></" + tag + ">";
    defineOfficialHost(tag);
    await settle();
    const el = document.querySelector(tag) as HTMLElement;
    const account = el.shadowRoot?.querySelector(".feedaccount ui-button") as HTMLElement;
    account.dispatchEvent(new Event("action"));
    await settle();
    return el;
  };

  it("keeps nostr-login as a choice without secret-key handling", async () => {
    authMocks.init.mockClear();
    const el = await openChooser("tentacle-host-login-nostr");
    const stage = el.shadowRoot?.querySelector(".hoststage") as HTMLElement;
    stage.style.setProperty("--t-panel-bg", "#e8eff1");
    await settle();
    const overlay = document.querySelector(".tentacle-login-card") as HTMLElement;
    expect(overlay.style.getPropertyValue("--t-panel-bg")).toBe("#e8eff1");
    expect(authMocks.init).toHaveBeenCalledWith(
      expect.objectContaining({
        methods: ["connect", "extension", "readOnly"],
        perms: "",
        localSignup: true,
      }),
    );
    (document.querySelector(".tentacle-login-nostr-login") as HTMLButtonElement).click();
    expect(authMocks.launch).toHaveBeenCalledWith("welcome-login");
    expect(authMocks.loginWithNosskey).not.toHaveBeenCalled();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
  });

  it("skips the Nosskey choice in a Home Screen web app", async () => {
    Object.defineProperty(window.navigator, "standalone", {
      value: true,
      configurable: true,
    });
    try {
      await openChooser("tentacle-host-login-home-screen");
      expect(authMocks.launch).toHaveBeenCalledWith("welcome-login");
      expect(authMocks.loginWithNosskey).not.toHaveBeenCalled();
      expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
    } finally {
      Reflect.deleteProperty(window.navigator, "standalone");
    }
  });

  it("skips the Nosskey choice in a Dock web app", async () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window.navigator, "userAgent", {
      value:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
      configurable: true,
    });
    window.matchMedia = (q: string) =>
      ({
        matches: q === "(display-mode: standalone)",
        media: q,
        addEventListener() {},
        removeEventListener() {},
      }) as MediaQueryList;
    try {
      await openChooser("tentacle-host-login-dock");
      expect(authMocks.launch).toHaveBeenCalledWith("welcome-login");
      expect(authMocks.loginWithNosskey).not.toHaveBeenCalled();
      expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
      Reflect.deleteProperty(window.navigator, "userAgent");
    }
  });

  it("saves the public key obtained through Nosskey", async () => {
    const pk = "9".repeat(64);
    authMocks.loginWithNosskey.mockResolvedValueOnce({ pubkey: pk, attempt: 1 });
    const el = await openChooser("tentacle-host-login-nosskey");
    (document.querySelector(".tentacle-login-nosskey") as HTMLButtonElement).click();
    await settle();
    expect(authMocks.loginWithNosskey).toHaveBeenCalledWith("ja");
    expect(localStorage.getItem("tentacle-pubkey")).toBe(pk);
    expect(el.shadowRoot?.querySelector("tentacle-viewer")?.getAttribute("pubkey")).toBe(pk);
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
  });

  it("does not revive a pending Nosskey login after clearLocalData", async () => {
    const pk = "8".repeat(64);
    let release: (value: { pubkey: string; attempt: number }) => void = () => {};
    authMocks.loginWithNosskey.mockImplementationOnce(
      () => new Promise<{ pubkey: string; attempt: number }>((resolve) => (release = resolve)),
    );
    const el = await openChooser("tentacle-host-login-nosskey-clear");
    (document.querySelector(".tentacle-login-nosskey") as HTMLButtonElement).click();
    await settle();
    await hostInternal(el as never)?.clearLocalData();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
    expect(authMocks.destroyNosskey).toHaveBeenCalled();
    release({ pubkey: pk, attempt: 1 });
    await settle();
    expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
    expect(el.shadowRoot?.querySelector("tentacle-viewer")?.getAttribute("pubkey")).toBeNull();
  });

  it("closes the chooser when nostr-login succeeds elsewhere", async () => {
    const pk = "7".repeat(64);
    await openChooser("tentacle-host-login-nlauth-closes");
    (window as unknown as { nostr: unknown }).nostr = {
      getPublicKey: () => Promise.resolve(pk),
    };
    document.dispatchEvent(new CustomEvent("nlAuth", { detail: { type: "login" } }));
    await settle();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
    expect(authMocks.releaseNosskey).toHaveBeenCalled();
    expect(localStorage.getItem("tentacle-pubkey")).toBe(pk);
  });

  it("does not let a stale nostr-login overwrite a Nosskey login", async () => {
    const nosskeyPk = "6".repeat(64);
    const stalePk = "5".repeat(64);
    let releaseStale: (value: string) => void = () => {};
    (window as unknown as { nostr: unknown }).nostr = {
      getPublicKey: () => new Promise<string>((resolve) => (releaseStale = resolve)),
    };
    authMocks.loginWithNosskey.mockResolvedValueOnce({ pubkey: nosskeyPk, attempt: 1 });
    await openChooser("tentacle-host-login-nosskey-stale-nlauth");
    document.dispatchEvent(new CustomEvent("nlAuth", { detail: { type: "login" } }));
    (document.querySelector(".tentacle-login-nosskey") as HTMLButtonElement).click();
    await settle();
    expect(localStorage.getItem("tentacle-pubkey")).toBe(nosskeyPk);
    releaseStale(stalePk);
    await settle();
    expect(localStorage.getItem("tentacle-pubkey")).toBe(nosskeyPk);
  });

  it("closes the chooser and releases Nosskey when the saved key is deleted elsewhere", async () => {
    await openChooser("tentacle-host-login-storage-delete");
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "tentacle-pubkey",
        oldValue: "4".repeat(64),
        newValue: null,
      }),
    );
    await settle();
    expect(document.querySelector(".tentacle-login-chooser")).toBeNull();
    expect(authMocks.releaseNosskey).toHaveBeenCalled();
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

  it("imports pubkey over the saved and legacy keys and strips it", async () => {
    const saved = "a".repeat(64);
    const legacy = "b".repeat(64);
    const imported = "c".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", saved);
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, pubkey: legacy }),
    );
    window.history.replaceState(null, "", `/?pubkey=${imported}&other=1`);
    document.body.innerHTML = "<tentacle-host-query4></tentacle-host-query4>";
    defineOfficialHost("tentacle-host-query4");
    await settle();
    const el = document.querySelector("tentacle-host-query4") as HTMLElement;
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.getAttribute("pubkey")).toBe(imported);
    expect(localStorage.getItem("tentacle-pubkey")).toBe(imported);
    expect(JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}")).toEqual({
      relays: [],
      positions: {},
    });
    expect(window.location.search).toBe("?other=1");
  });

  it("clears the saved and legacy keys for an empty pubkey", async () => {
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", "a".repeat(64));
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, pubkey: "b".repeat(64) }),
    );
    window.history.replaceState(null, "", "/?pubkey=");
    document.body.innerHTML = "<tentacle-host-query5></tentacle-host-query5>";
    defineOfficialHost("tentacle-host-query5");
    await settle();
    const el = document.querySelector("tentacle-host-query5") as HTMLElement;
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.getAttribute("pubkey")).toBeNull();
    expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
    expect(localStorage.getItem("tentacle-settings")).not.toContain("b".repeat(64));
    expect(window.location.search).toBe("");
  });

  it("keeps the saved key for an invalid pubkey and still strips it", async () => {
    const saved = "a".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", saved);
    window.history.replaceState(null, "", "/?pubkey=nope&theme=dark");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      document.body.innerHTML = "<tentacle-host-query6></tentacle-host-query6>";
      defineOfficialHost("tentacle-host-query6");
      await settle();
      const el = document.querySelector("tentacle-host-query6") as HTMLElement;
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("pubkey")).toBe(saved);
      expect(localStorage.getItem("tentacle-pubkey")).toBe(saved);
      expect(viewer.getAttribute("theme")).toBe("dark");
      expect(window.location.search).toBe("");
      expect(warn).toHaveBeenCalledWith(
        "tentacle-host: ignored invalid query parameter(s): pubkey",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps pubkey in the URL when saving it fails and retries on reconnect", async () => {
    const saved = "a".repeat(64);
    const imported = "c".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", saved);
    window.history.replaceState(null, "", `/?pubkey=${imported}`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = Storage.prototype.setItem;
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === "tentacle-pubkey") throw new Error("quota");
      return setItem.call(this, key, value);
    });
    try {
      document.body.innerHTML = "<tentacle-host-query7></tentacle-host-query7>";
      defineOfficialHost("tentacle-host-query7");
      await settle();
      const el = document.querySelector("tentacle-host-query7") as HTMLElement;
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("pubkey")).toBe(saved);
      expect(localStorage.getItem("tentacle-pubkey")).toBe(saved);
      expect(window.location.search).toBe(`?pubkey=${imported}`);
      setSpy.mockRestore();
      el.remove();
      document.body.appendChild(el);
      await settle();
      const reconnected = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(reconnected.getAttribute("pubkey")).toBe(imported);
      expect(localStorage.getItem("tentacle-pubkey")).toBe(imported);
      expect(window.location.search).toBe("");
    } finally {
      setSpy.mockRestore();
      warn.mockRestore();
    }
  });

  it("does not revive an imported pubkey after logout and reconnect", async () => {
    const imported = "c".repeat(64);
    localStorage.clear();
    window.history.replaceState(null, "", `/?pubkey=${imported}`);
    document.body.innerHTML = "<tentacle-host-query8></tentacle-host-query8>";
    defineOfficialHost("tentacle-host-query8");
    await settle();
    const el = document.querySelector("tentacle-host-query8") as HTMLElement;
    expect(localStorage.getItem("tentacle-pubkey")).toBe(imported);
    localStorage.removeItem("tentacle-pubkey");
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "tentacle-pubkey",
        oldValue: imported,
        newValue: null,
      }),
    );
    await settle();
    el.remove();
    document.body.appendChild(el);
    await settle();
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.getAttribute("pubkey")).toBeNull();
    expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
  });

  it("does not revive the legacy key when clearing pubkey and saving settings fails", async () => {
    const legacy = "b".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", "a".repeat(64));
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, pubkey: legacy }),
    );
    window.history.replaceState(null, "", "/?pubkey=");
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
      document.body.innerHTML = "<tentacle-host-query9></tentacle-host-query9>";
      defineOfficialHost("tentacle-host-query9");
      await settle();
      const el = document.querySelector("tentacle-host-query9") as HTMLElement;
      expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
      expect(window.location.search).toBe("?pubkey=");
      setSpy.mockRestore();
      el.remove();
      document.body.appendChild(el);
      await settle();
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("pubkey")).toBeNull();
      expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
      expect(localStorage.getItem("tentacle-settings")).not.toContain(legacy);
      expect(window.location.search).toBe("");
    } finally {
      setSpy.mockRestore();
      warn.mockRestore();
    }
  });

  it("shows no pubkey when importing one cannot be saved and none was saved", async () => {
    const imported = "c".repeat(64);
    localStorage.clear();
    window.history.replaceState(null, "", `/?pubkey=${imported}`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = Storage.prototype.setItem;
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === "tentacle-pubkey") throw new Error("quota");
      return setItem.call(this, key, value);
    });
    try {
      document.body.innerHTML = "<tentacle-host-query10></tentacle-host-query10>";
      defineOfficialHost("tentacle-host-query10");
      await settle();
      const el = document.querySelector("tentacle-host-query10") as HTMLElement;
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("pubkey")).toBeNull();
      expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
      expect(window.location.search).toBe(`?pubkey=${imported}`);
    } finally {
      setSpy.mockRestore();
      warn.mockRestore();
    }
  });

  it("keeps an empty pubkey in the URL when deleting the saved key fails", async () => {
    const saved = "a".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", saved);
    window.history.replaceState(null, "", "/?pubkey=");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const removeItem = Storage.prototype.removeItem;
    const removeSpy = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === "tentacle-pubkey") throw new Error("denied");
      return removeItem.call(this, key);
    });
    try {
      document.body.innerHTML = "<tentacle-host-query11></tentacle-host-query11>";
      defineOfficialHost("tentacle-host-query11");
      await settle();
      const el = document.querySelector("tentacle-host-query11") as HTMLElement;
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("pubkey")).toBe(saved);
      expect(localStorage.getItem("tentacle-pubkey")).toBe(saved);
      expect(window.location.search).toBe("?pubkey=");
      removeSpy.mockRestore();
      el.remove();
      document.body.appendChild(el);
      await settle();
      const reconnected = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(reconnected.getAttribute("pubkey")).toBeNull();
      expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
      expect(window.location.search).toBe("");
    } finally {
      removeSpy.mockRestore();
      warn.mockRestore();
    }
  });

  it("keeps the URL when only saving settings fails after importing pubkey", async () => {
    const imported = "c".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", "a".repeat(64));
    window.history.replaceState(null, "", `/?pubkey=${imported}&theme=dark`);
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
      document.body.innerHTML = "<tentacle-host-query12></tentacle-host-query12>";
      defineOfficialHost("tentacle-host-query12");
      await settle();
      const el = document.querySelector("tentacle-host-query12") as HTMLElement;
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("pubkey")).toBe(imported);
      expect(localStorage.getItem("tentacle-pubkey")).toBe(imported);
      expect(window.location.search).toBe(`?pubkey=${imported}&theme=dark`);
      setSpy.mockRestore();
      el.remove();
      document.body.appendChild(el);
      await settle();
      expect(window.location.search).toBe("");
    } finally {
      setSpy.mockRestore();
      warn.mockRestore();
    }
  });

  it("strips an invalid pubkey given on its own", async () => {
    const saved = "a".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", saved);
    window.history.replaceState(null, "", "/?pubkey=nope");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      document.body.innerHTML = "<tentacle-host-query13></tentacle-host-query13>";
      defineOfficialHost("tentacle-host-query13");
      await settle();
      const el = document.querySelector("tentacle-host-query13") as HTMLElement;
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("pubkey")).toBe(saved);
      expect(localStorage.getItem("tentacle-pubkey")).toBe(saved);
      expect(window.location.search).toBe("");
    } finally {
      warn.mockRestore();
    }
  });

  it("discards a pending pubkey import when the saved key is deleted elsewhere", async () => {
    const saved = "a".repeat(64);
    const imported = "c".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", saved);
    window.history.replaceState(null, "", `/?pubkey=${imported}&other=1`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = Storage.prototype.setItem;
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === "tentacle-pubkey") throw new Error("quota");
      return setItem.call(this, key, value);
    });
    try {
      document.body.innerHTML = "<tentacle-host-query14></tentacle-host-query14>";
      defineOfficialHost("tentacle-host-query14");
      await settle();
      const el = document.querySelector("tentacle-host-query14") as HTMLElement;
      expect(window.location.search).toBe(`?pubkey=${imported}&other=1`);
      setSpy.mockRestore();
      localStorage.removeItem("tentacle-pubkey");
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "tentacle-pubkey",
          oldValue: saved,
          newValue: null,
        }),
      );
      await settle();
      expect(window.location.search).toBe("?other=1");
      el.remove();
      document.body.appendChild(el);
      await settle();
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("pubkey")).toBeNull();
      expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
    } finally {
      setSpy.mockRestore();
      warn.mockRestore();
    }
  });

  it("keeps showing the legacy key when importing pubkey cannot be saved", async () => {
    const legacy = "b".repeat(64);
    const imported = "c".repeat(64);
    localStorage.clear();
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, pubkey: legacy }),
    );
    window.history.replaceState(null, "", `/?pubkey=${imported}`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = Storage.prototype.setItem;
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === "tentacle-pubkey") throw new Error("quota");
      return setItem.call(this, key, value);
    });
    try {
      document.body.innerHTML = "<tentacle-host-query15></tentacle-host-query15>";
      defineOfficialHost("tentacle-host-query15");
      await settle();
      const el = document.querySelector("tentacle-host-query15") as HTMLElement;
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("pubkey")).toBe(legacy);
      expect(window.location.search).toBe(`?pubkey=${imported}`);
    } finally {
      setSpy.mockRestore();
      warn.mockRestore();
    }
  });

  it("does not revive the legacy key after discarding a pending import", async () => {
    const legacy = "b".repeat(64);
    const imported = "c".repeat(64);
    localStorage.clear();
    localStorage.setItem("tentacle-pubkey", "a".repeat(64));
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, pubkey: legacy }),
    );
    window.history.replaceState(null, "", `/?pubkey=${imported}`);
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
      document.body.innerHTML = "<tentacle-host-query16></tentacle-host-query16>";
      defineOfficialHost("tentacle-host-query16");
      await settle();
      const el = document.querySelector("tentacle-host-query16") as HTMLElement;
      expect(localStorage.getItem("tentacle-pubkey")).toBe(imported);
      expect(window.location.search).toBe(`?pubkey=${imported}`);
      localStorage.removeItem("tentacle-pubkey");
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "tentacle-pubkey",
          oldValue: imported,
          newValue: null,
        }),
      );
      await settle();
      expect(window.location.search).toBe("");
      setSpy.mockRestore();
      el.remove();
      document.body.appendChild(el);
      await settle();
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.getAttribute("pubkey")).toBeNull();
      expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
      expect(localStorage.getItem("tentacle-settings")).not.toContain(legacy);
    } finally {
      setSpy.mockRestore();
      warn.mockRestore();
    }
  });
});

describe("official page nostr-login dialog size", () => {
  it("insets the login card inside nl-auth's shadow tree once", async () => {
    document.body.innerHTML = "<tentacle-host-nlsize></tentacle-host-nlsize>";
    defineOfficialHost("tentacle-host-nlsize");
    const dialog = document.createElement("dialog");
    const nl = document.createElement("nl-auth");
    nl.attachShadow({ mode: "open" });
    dialog.appendChild(nl);
    document.body.appendChild(dialog);
    await settle();
    const styles = nl.shadowRoot?.querySelectorAll("style[data-tentacle-nl-card]");
    expect(styles).toHaveLength(1);
    expect(styles?.[0].textContent).toBe(
      ".nl-bg{width:min(512px,calc(100% - 32px))!important;" +
        "margin-inline:auto!important;" +
        "max-height:calc(100% - 32px)!important;" +
        "overflow-x:hidden!important;overflow-y:auto!important}",
    );
    dialog.remove();
    document.body.appendChild(dialog);
    await settle();
    expect(nl.shadowRoot?.querySelectorAll("style[data-tentacle-nl-card]")).toHaveLength(1);
    const bare = document.createElement("nl-auth");
    bare.attachShadow({ mode: "open" });
    document.body.appendChild(bare);
    await settle();
    expect(bare.shadowRoot?.querySelectorAll("style[data-tentacle-nl-card]")).toHaveLength(1);
  });

  it("pins the upstream card class the size override targets", async () => {
    const { readFileSync } = await import("node:fs");
    const dist = readFileSync("node_modules/nostr-login/dist/index.esm.js", "utf8");
    expect(dist).toContain("nl-bg relative z-[81] w-full");
  });
});
