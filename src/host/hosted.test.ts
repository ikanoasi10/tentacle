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

const ownRelays = (urls: string[]) => ({
  urls,
  event: {
    id: "own-relays",
    pubkey: "a".repeat(64),
    created_at: 1,
    kind: 10002,
    tags: urls.map((url) => ["r", url]),
    content: "",
  },
});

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
    const relayBtn = el.shadowRoot?.querySelector(".toolbar .toolbtn") as HTMLElement;
    expect(relayBtn.getAttribute("aria-label")).toBe("Relay list");
    const relayPop = relayBtn.closest("ui-popover") as HTMLElement;
    relayPop.dispatchEvent(new CustomEvent("openchange", { detail: { value: true } }));
    expect(relayBtn.textContent).toBe("×");
    expect(relayBtn.getAttribute("aria-label")).toBe("Close Relay list");
    expect(el.shadowRoot?.querySelector(".relaytip")?.textContent).toBe("Close Relay list");
    relayPop.dispatchEvent(new CustomEvent("openchange", { detail: { value: false } }));
    expect(relayBtn.getAttribute("aria-label")).toBe("Relay list");
    expect(el.shadowRoot?.querySelector(".relaytip")?.textContent).toBe("Relay list");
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

  it("hides the host chrome while importing relays", async () => {
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: {
          relays: [{ url: "wss://relay-a.example.com", on: true }],
          positions: {},
          pubkey: "a".repeat(64),
        },
        hasStorage: true,
      },
      undefined,
      "tentacle-host-loading",
    );
    const el = document.createElement("tentacle-host-loading");
    document.body.appendChild(el);
    await flush();
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(el.shadowRoot?.querySelector(".hoststage")?.classList.contains("loading")).toBe(false);
    el.shadowRoot?.querySelector(".easywrap")?.dispatchEvent(new CustomEvent("action"));
    expect(el.shadowRoot?.querySelector(".hoststage")?.classList.contains("loading")).toBe(true);
    expect((viewer.shadowRoot?.querySelector(".loader") as HTMLElement | null)?.hidden).toBe(false);
    el.remove();
  });

  it("hides the host chrome while the buzz feed is fetching", async () => {
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: {
          relays: [{ url: "wss://relay-a.example.com", on: true }],
          positions: {},
          feed: "buzz",
        },
        hasStorage: true,
      },
      undefined,
      "tentacle-host-buzz-loading",
    );
    const el = document.createElement("tentacle-host-buzz-loading");
    document.body.appendChild(el);
    await flush();
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(el.shadowRoot?.querySelector(".hoststage")?.classList.contains("loading")).toBe(true);
    expect((viewer.shadowRoot?.querySelector(".loader") as HTMLElement | null)?.hidden).toBe(false);
    expect(viewer.shadowRoot?.querySelector(".stage")?.classList.contains("loading")).toBe(true);
    el.remove();
    expect(viewer.shadowRoot?.querySelector(".stage")?.classList.contains("loading")).toBe(false);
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
    const fetchOwnRelays = vi.fn(async () =>
      ownRelays(["wss://relay-a.example.com", "wss://relay-b.example.com"]),
    );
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
    const fetchOwnRelays = vi.fn(async () => ownRelays(["wss://relay-a.example.com"]));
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

  it("refetches own relays after local data is cleared", async () => {
    const resolvers: Array<(value: ReturnType<typeof ownRelays>) => void> = [];
    const fetchOwnRelays = vi.fn(
      () =>
        new Promise<ReturnType<typeof ownRelays>>((resolve) => {
          resolvers.push(resolve);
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
    expect(fetchOwnRelays).toHaveBeenCalledTimes(2);
    resolvers[0]?.(ownRelays(["wss://stale.example.com"]));
    await flush();
    expect(el.shadowRoot.querySelectorAll(".chip")).toHaveLength(0);
    resolvers[1]?.(ownRelays(["wss://relay-a.example.com"]));
    await flush();
    expect(el.shadowRoot.querySelectorAll(".chip")).toHaveLength(1);
    const viewer = el.shadowRoot.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    el.remove();
  });

  it("syncs own relays over saved relays", async () => {
    const saved: Array<{ relays: unknown; positions: unknown }> = [];
    const store: SettingsStore = {
      load: () => emptySettings(),
      save: (settings) => saved.push(JSON.parse(JSON.stringify(settings))),
      clear: () => {},
    };
    defineHost(
      {
        settingsStore: store,
        initialSettings: {
          relays: [
            { url: "wss://stale.example.com", on: true },
            { url: "wss://off.example.com", on: false },
            { url: "wss://on.example.com", on: true },
          ],
          positions: {
            "wss://stale.example.com": { x: 0.1, y: 0.1 },
            "wss://off.example.com": { x: 0.2, y: 0.2 },
            "wss://on.example.com": { x: 0.3, y: 0.3 },
          },
        },
        hasStorage: true,
        relayListOnly: true,
        buzzEnabled: false,
        getPubkey: async () => "a".repeat(64),
        fetchOwnRelays: async () =>
          ownRelays(["wss://off.example.com", "wss://on.example.com", "wss://new.example.com"]),
      },
      undefined,
      "tentacle-host-own-relays-sync",
    );
    const el = document.createElement("tentacle-host-own-relays-sync");
    document.body.appendChild(el);
    await flush();
    expect(el.shadowRoot?.querySelectorAll(".chip")).toHaveLength(3);
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.shadowRoot?.querySelectorAll(".node")).toHaveLength(3);
    expect(saved.at(-1)).toMatchObject({
      relays: [
        { url: "wss://off.example.com", on: true },
        { url: "wss://on.example.com", on: true },
        { url: "wss://new.example.com", on: true },
      ],
      positions: {
        "wss://off.example.com": { x: 0.2, y: 0.2 },
        "wss://on.example.com": { x: 0.3, y: 0.3 },
      },
    });
    el.remove();
  });

  it("keeps saved relays and retries when fetching own relays fails", async () => {
    const fetchOwnRelays = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(ownRelays(["wss://new.example.com"]));
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: {
          relays: [{ url: "wss://saved.example.com", on: true }],
          positions: {},
        },
        hasStorage: true,
        relayListOnly: true,
        buzzEnabled: false,
        getPubkey: async () => "a".repeat(64),
        fetchOwnRelays,
      },
      undefined,
      "tentacle-host-own-relays-retry",
    );
    const el = document.createElement("tentacle-host-own-relays-retry");
    vi.useFakeTimers();
    try {
      document.body.appendChild(el);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchOwnRelays).toHaveBeenCalledOnce();
      expect(el.shadowRoot?.querySelector<HTMLElement>(".chip")?.dataset.url).toBe(
        "wss://saved.example.com",
      );
      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchOwnRelays).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchOwnRelays).toHaveBeenCalledTimes(2);
      expect(el.shadowRoot?.querySelector<HTMLElement>(".chip")?.dataset.url).toBe(
        "wss://new.example.com",
      );
      const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
      expect(viewer.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
      el.remove();
    }
  });

  it("stops retrying own relays after three attempts", async () => {
    const fetchOwnRelays = vi.fn(async () => null);
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: {
          relays: [{ url: "wss://saved.example.com", on: true }],
          positions: {},
        },
        hasStorage: true,
        relayListOnly: true,
        buzzEnabled: false,
        getPubkey: async () => "a".repeat(64),
        fetchOwnRelays,
      },
      undefined,
      "tentacle-host-own-relays-retry-cap",
    );
    const el = document.createElement("tentacle-host-own-relays-retry-cap");
    vi.useFakeTimers();
    try {
      document.body.appendChild(el);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(5000);
      await vi.advanceTimersByTimeAsync(5000);
      expect(fetchOwnRelays).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(20000);
      expect(fetchOwnRelays).toHaveBeenCalledTimes(3);
      expect(el.shadowRoot?.querySelector<HTMLElement>(".chip")?.dataset.url).toBe(
        "wss://saved.example.com",
      );
    } finally {
      vi.useRealTimers();
      el.remove();
    }
  });

  it("clears saved relays when the own relay list has no read relays", async () => {
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: {
          relays: [{ url: "wss://saved.example.com", on: true }],
          positions: { "wss://saved.example.com": { x: 0.2, y: 0.2 } },
        },
        hasStorage: true,
        relayListOnly: true,
        buzzEnabled: false,
        getPubkey: async () => "a".repeat(64),
        fetchOwnRelays: async () => ownRelays([]),
      },
      undefined,
      "tentacle-host-own-relays-empty",
    );
    const el = document.createElement("tentacle-host-own-relays-empty");
    document.body.appendChild(el);
    await flush();
    expect(el.shadowRoot?.querySelectorAll(".chip")).toHaveLength(0);
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
    el.remove();
  });

  it("ignores a shell pubkey that resolves after reconnecting", async () => {
    const resolvers: Array<(value: string) => void> = [];
    const getPubkey = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const fetchOwnRelays = vi.fn(async () => ownRelays(["wss://relay-a.example.com"]));
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: emptySettings(),
        hasStorage: false,
        relayListOnly: true,
        buzzEnabled: false,
        getPubkey,
        fetchOwnRelays,
      },
      undefined,
      "tentacle-host-own-relays-reconnect",
    );
    const el = document.createElement("tentacle-host-own-relays-reconnect");
    document.body.appendChild(el);
    await flush();
    expect(getPubkey).toHaveBeenCalledOnce();
    el.remove();
    document.body.appendChild(el);
    await flush();
    expect(getPubkey).toHaveBeenCalledTimes(2);
    resolvers[0]?.("b".repeat(64));
    await flush();
    const viewer = el.shadowRoot?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.getAttribute("pubkey")).toBeNull();
    expect(fetchOwnRelays).not.toHaveBeenCalled();
    resolvers[1]?.("a".repeat(64));
    await flush();
    expect(fetchOwnRelays).toHaveBeenCalledWith("a".repeat(64));
    expect(el.shadowRoot?.querySelectorAll(".chip")).toHaveLength(1);
    el.remove();
  });

  it("does not fetch own relays for an invalid shell pubkey", async () => {
    const fetchOwnRelays = vi.fn(async () => ownRelays(["wss://relay-a.example.com"]));
    defineHost(
      {
        settingsStore: memoryStore,
        initialSettings: emptySettings(),
        hasStorage: false,
        relayListOnly: true,
        buzzEnabled: false,
        getPubkey: async () => "not-a-key",
        fetchOwnRelays,
      },
      undefined,
      "tentacle-host-own-relays-invalid",
    );
    const el = document.createElement("tentacle-host-own-relays-invalid");
    document.body.appendChild(el);
    await flush();
    expect(fetchOwnRelays).not.toHaveBeenCalled();
    expect(el.shadowRoot?.querySelectorAll(".chip")).toHaveLength(0);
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

  it("persists imported initial settings after migrating a legacy key", async () => {
    const save = vi.fn();
    const savePubkey = vi.fn();
    defineHost(
      {
        settingsStore: { load: () => emptySettings(), save, clear: () => {} },
        initialSettings: {
          relays: [],
          positions: {},
          theme: "light",
          legacyPubkey: "b".repeat(64),
        },
        persistInitialSettings: true,
        hasStorage: true,
        pubkeyStore: { load: () => null, save: savePubkey },
      },
      undefined,
      "tentacle-host-query-import",
    );
    const el = document.createElement("tentacle-host-query-import");
    document.body.appendChild(el);
    await flush();
    expect(savePubkey).toHaveBeenCalledWith("b".repeat(64));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].theme).toBe("light");
    expect(save.mock.calls[0][0].legacyPubkey).toBeUndefined();
    el.remove();

    const savePlain = vi.fn();
    defineHost(
      {
        settingsStore: { load: () => emptySettings(), save: savePlain, clear: () => {} },
        initialSettings: { relays: [], positions: {}, theme: "dark" },
        persistInitialSettings: true,
        hasStorage: true,
      },
      undefined,
      "tentacle-host-query-import-plain",
    );
    const plain = document.createElement("tentacle-host-query-import-plain");
    document.body.appendChild(plain);
    await flush();
    expect(savePlain).toHaveBeenCalledTimes(1);
    expect(savePlain.mock.calls[0][0].theme).toBe("dark");
    plain.remove();

    const saveOff = vi.fn();
    defineHost(
      {
        settingsStore: { load: () => emptySettings(), save: saveOff, clear: () => {} },
        initialSettings: { relays: [], positions: {}, theme: "dark" },
        hasStorage: true,
      },
      undefined,
      "tentacle-host-query-import-off",
    );
    const off = document.createElement("tentacle-host-query-import-off");
    document.body.appendChild(off);
    await flush();
    expect(saveOff).not.toHaveBeenCalled();
    off.remove();
  });
});
