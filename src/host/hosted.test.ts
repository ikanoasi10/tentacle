// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { flush } from "../test-helpers";
import { installJsdomStubs } from "../viewer/test-stubs";
import { defineHost, hostInternal } from "./host";
import { emptySettings, type SettingsStore } from "./settings";

installJsdomStubs();
window.matchMedia = (q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as MediaQueryList;

class FakeWS {
  static instances: FakeWS[] = [];
  readyState = 0;
  sent: unknown[][] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeWS.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as unknown[]);
  }
  close() {
    this.readyState = 3;
  }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;

const memoryStore: SettingsStore = {
  load: () => emptySettings(),
  save: () => {},
  clear: () => {},
};

defineHost({
  settingsStore: memoryStore,
  initialSettings: emptySettings(),
  hasStorage: false,
  relayListOnly: true,
  buzzEnabled: false,
});

describe("napplet host", () => {
  it("shows the relay list without editing or a settings hint", async () => {
    const el = document.createElement("tentacle-host");
    document.body.appendChild(el);
    await flush();
    expect(el.shadowRoot?.querySelector(".themebar ui-popover")).not.toBeNull();
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.shadowRoot?.querySelector(".brand")?.textContent).toBe("Tentacle");
    expect(viewer.shadowRoot?.querySelector(".hint")?.textContent).toBe("");
    expect(el.shadowRoot?.querySelector(".toolbar .toolbtn")?.getAttribute("aria-label")).toBe(
      "Relay list",
    );
    expect(el.shadowRoot?.querySelector(".bombbtn")).toBeNull();
    expect(el.shadowRoot?.querySelector(".addbox")).toBeNull();
    expect((el.shadowRoot?.querySelector(".import") as HTMLElement | null)?.hidden).toBe(true);
    const errors: unknown[] = [];
    const handler = (e: ErrorEvent) => {
      errors.push(e.error ?? e.message);
      e.preventDefault();
    };
    window.addEventListener("error", handler);
    el.shadowRoot?.querySelector(".easywrap")?.dispatchEvent(new CustomEvent("action"));
    window.removeEventListener("error", handler);
    expect(errors.length).toBeGreaterThan(0);
    el.remove();
  });

  it("never rings the relay button", async () => {
    const el = document.createElement("tentacle-host");
    document.body.appendChild(el);
    await flush();
    expect(el.shadowRoot?.querySelector(".toolbar .toolbtn")?.classList.contains("attention")).toBe(
      false,
    );
    el.remove();
  });

  it("wires every corner even when a saved relay URL contains a comma", async () => {
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: {
          relays: [{ url: "wss://example.com?a=1,2", on: true }],
          positions: {},
        },
        hasStorage: true,
      },
      undefined,
      "tentacle-host-comma",
    );
    const el = document.createElement("tentacle-host-comma");
    document.body.appendChild(el);
    await flush();
    const root = el.shadowRoot;
    expect(root?.querySelector(".feedbar ui-popover")).not.toBeNull();
    expect(root?.querySelector(".themebar ui-popover")).not.toBeNull();
    expect(root?.querySelector(".toolbar .toolbtn")).not.toBeNull();
    expect(root?.querySelector(".bombbtn")).not.toBeNull();
    const viewer = root?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.getAttribute("relays")).toBeNull();
    expect(viewer.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    expect(viewer.shadowRoot?.querySelector(".aboutbtn")).not.toBeNull();
    el.remove();
  });

  it("wires every corner where outerHTML cannot be assigned", async () => {
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: {
          relays: [
            { url: "wss://relay-a.example.com", on: true },
            { url: "wss://relay-b.example.com", on: true },
            { url: "wss://relay-c.example.com", on: true },
          ],
          positions: {},
          dataSaver: true,
        },
        hasStorage: true,
        login: { launch: () => {} },
      },
      undefined,
      "tentacle-host-webkit",
    );
    const proto = Element.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "outerHTML");
    Object.defineProperty(proto, "outerHTML", {
      configurable: true,
      get: desc?.get,
      set() {
        throw new Error("NoModificationAllowedError");
      },
    });
    const el = document.createElement("tentacle-host-webkit");
    try {
      el.setAttribute("lang", "ja");
      document.body.appendChild(el);
      await flush();
      el.setAttribute("lang", "en");
      await flush();
      const root = el.shadowRoot;
      expect(root?.querySelectorAll(".hoststage")).toHaveLength(1);
      const viewer = root?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.shadowRoot?.querySelectorAll(".empty")).toHaveLength(1);
      expect(root?.querySelector(".feedbar ui-popover")).not.toBeNull();
      expect(root?.querySelector(".themebar ui-popover")).not.toBeNull();
      expect(root?.querySelector(".toolbar .toolbtn")).not.toBeNull();
      expect(root?.querySelector(".bombbtn")).not.toBeNull();
      expect(root?.querySelectorAll(".chip")).toHaveLength(3);
      expect(root?.querySelector(".addbox")).not.toBeNull();
      expect((root?.querySelector(".import") as HTMLElement | null)?.hidden).toBe(false);
      expect((viewer.shadowRoot?.querySelector(".hint") as HTMLElement | null)?.hidden).toBe(true);
    } finally {
      if (desc) Object.defineProperty(proto, "outerHTML", desc);
      el.remove();
    }
  });

  it("shows the shell user's read relays in the list and on the stage", async () => {
    const pubkey = "a".repeat(64);
    const fetchOwnRelays = vi.fn(async () => [
      "wss://relay-a.example.com",
      "wss://relay-b.example.com",
    ]);
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: emptySettings(),
        hasStorage: false,
        relayListOnly: true,
        buzzEnabled: false,
        getPubkey: async () => pubkey,
        fetchOwnRelays,
      },
      undefined,
      "tentacle-host-own-relays",
    );
    const el = document.createElement("tentacle-host-own-relays");
    document.body.appendChild(el);
    await flush();
    expect(fetchOwnRelays).toHaveBeenCalledWith(pubkey);
    expect(el.shadowRoot?.querySelectorAll(".chip")).toHaveLength(2);
    expect(el.shadowRoot?.querySelector(".addbox")).toBeNull();
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.shadowRoot?.querySelectorAll(".node")).toHaveLength(2);
    el.remove();
  });

  it("does not fetch own relays outside the read-only relay list", async () => {
    const fetchOwnRelays = vi.fn(async () => ["wss://relay-a.example.com"]);
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: emptySettings(),
        hasStorage: false,
        getPubkey: async () => "a".repeat(64),
        fetchOwnRelays,
      },
      undefined,
      "tentacle-host-no-own-relays",
    );
    const el = document.createElement("tentacle-host-no-own-relays");
    document.body.appendChild(el);
    await flush();
    expect(fetchOwnRelays).not.toHaveBeenCalled();
    expect(el.shadowRoot?.querySelectorAll(".chip")).toHaveLength(0);
    el.remove();
  });

  it("does not restore own relays fetched before local data is cleared", async () => {
    let resolveRelays: (urls: string[]) => void = () => {};
    const fetchOwnRelays = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          resolveRelays = resolve;
        }),
    );
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: emptySettings(),
        hasStorage: true,
        relayListOnly: true,
        buzzEnabled: false,
        getPubkey: async () => "a".repeat(64),
        fetchOwnRelays,
      },
      undefined,
      "tentacle-host-own-relays-clear",
    );
    const el = document.createElement("tentacle-host-own-relays-clear") as HTMLElement & {
      shadowRoot: ShadowRoot;
    };
    document.body.appendChild(el);
    await flush();
    expect(fetchOwnRelays).toHaveBeenCalledOnce();
    await hostInternal(el as never)?.clearLocalData();
    resolveRelays(["wss://relay-a.example.com"]);
    await flush();
    expect(el.shadowRoot.querySelectorAll(".chip")).toHaveLength(0);
    const viewer = el.shadowRoot.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
    el.remove();
  });

  it("shows the bomb when the shell offers storage", async () => {
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: emptySettings(),
        hasStorage: true,
        relayListOnly: true,
        buzzEnabled: false,
      },
      undefined,
      "tentacle-host-stored",
    );
    const el = document.createElement("tentacle-host-stored");
    document.body.appendChild(el);
    await flush();
    expect(el.shadowRoot?.querySelector(".bombbtn")).not.toBeNull();
    el.remove();
  });

  it("does not use lookup relays when no runtime is given", async () => {
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: {
          relays: [],
          positions: {},
          pubkey: "a".repeat(64),
          feed: "follow",
        },
        hasStorage: false,
      },
      undefined,
      "tentacle-host-default-runtime",
    );
    FakeWS.instances = [];
    const el = document.createElement("tentacle-host-default-runtime");
    document.body.appendChild(el);
    await flush();
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(FakeWS.instances).toEqual([]);
    el.remove();
  });
});
