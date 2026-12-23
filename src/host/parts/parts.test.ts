// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { flush } from "../../test-helpers";
import { installJsdomStubs } from "../../viewer/test-stubs";
import { createTentacleParts, type SettingsStore } from "./parts";
import { emptySettings } from "../settings";

installJsdomStubs();
window.matchMedia = (q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as MediaQueryList;

class FakeWS {
  readyState = 0;
  sent: unknown[][] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data) as unknown[]);
  }
  close() {
    this.readyState = 3;
  }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;

function placeViewer(): HTMLElement {
  const viewer = document.createElement("tentacle-viewer");
  document.body.appendChild(viewer);
  return viewer;
}

describe("auxiliary parts", () => {
  it("returns each corner control as its own element around a separate viewer", async () => {
    const viewer = placeViewer();
    const store: SettingsStore = {
      load: () => emptySettings(),
      save: vi.fn(),
      clear: vi.fn(),
    };
    const launch = vi.fn();
    const onChange = vi.fn();
    const parts = createTentacleParts({
      viewer: viewer as never,
      settingsStore: store,
      hasStorage: true,
      login: { launch },
      onChange,
    });
    const feed = parts.feedControl();
    const relay = parts.relayControl();
    const theme = parts.themeControl();
    const clear = parts.clearControl();
    document.body.append(feed, relay, theme, clear);
    await parts.ready;
    await flush();

    expect(feed.dataset.tentaclePart).toBe("feed");
    expect(feed.shadowRoot?.querySelector(".feedbar ui-popover")).not.toBeNull();
    expect(relay.shadowRoot?.querySelector(".toolbar .toolbtn")).not.toBeNull();
    expect(relay.shadowRoot?.querySelector(".addbox")).not.toBeNull();
    expect(theme.shadowRoot?.querySelector(".themebar ui-popover")).not.toBeNull();
    expect(clear.shadowRoot?.querySelector(".bombbar ui-popover")).not.toBeNull();
    expect(viewer.shadowRoot?.querySelector(".feedbar")).toBeNull();

    const pubkey = "a".repeat(64);
    parts.applyPubkey(pubkey);
    await flush();
    expect(viewer.getAttribute("pubkey")).toBe(pubkey);
    expect(parts.getState().pubkey).toBe(pubkey);
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ pubkey }));

    const input = relay.shadowRoot?.querySelector(".addbox input") as HTMLInputElement;
    input.value = "wss://relay.example.com";
    relay.shadowRoot?.querySelector(".addbox ui-button")?.dispatchEvent(new CustomEvent("action"));
    await flush();
    expect(parts.getState().relays).toEqual(["wss://relay.example.com"]);
    expect(relay.shadowRoot?.querySelector(".chip")?.textContent).toContain("relay.example.com");

    parts.dispose();
    viewer.remove();
  });

  it("labels the relay button as close while its popover is open", async () => {
    const viewer = placeViewer();
    const parts = createTentacleParts({ viewer: viewer as never, hasStorage: false });
    const relay = parts.relayControl();
    document.body.appendChild(relay);
    await parts.ready;
    await flush();
    const btn = relay.shadowRoot?.querySelector(".toolbar .toolbtn") as HTMLElement;
    const pop = btn.closest("ui-popover") as HTMLElement;
    const tip = () => relay.shadowRoot?.querySelector(".relaytip")?.textContent;
    expect(btn.getAttribute("aria-label")).toBe("Relay settings");
    expect(tip()).toBe("Relay settings");
    pop.dispatchEvent(new CustomEvent("openchange", { detail: { value: true } }));
    expect(btn.textContent).toBe("×");
    expect(btn.getAttribute("aria-label")).toBe("Close Relay settings");
    expect(tip()).toBe("Close Relay settings");
    pop.dispatchEvent(new CustomEvent("openchange", { detail: { value: false } }));
    expect(btn.getAttribute("aria-label")).toBe("Relay settings");
    expect(tip()).toBe("Relay settings");
    parts.dispose();
    viewer.remove();
  });

  it("keeps settings in memory when storage is off", async () => {
    localStorage.removeItem("tentacle-settings");
    const viewer = placeViewer();
    const pubkey = "b".repeat(64);
    const parts = createTentacleParts({
      viewer: viewer as never,
      hasStorage: false,
      initialSettings: { relays: [], positions: {}, legacyPubkey: pubkey },
      login: { launch: vi.fn() },
    });
    document.body.appendChild(parts.feedControl());
    await parts.ready;
    await flush();
    expect(localStorage.getItem("tentacle-settings")).toBeNull();
    expect(viewer.getAttribute("pubkey")).toBe(pubkey);
    parts.dispose();
    viewer.remove();
  });

  it("does not revive a legacy key when the page owns no login", async () => {
    const viewer = placeViewer();
    const store: SettingsStore = {
      load: () => ({ relays: [], positions: {}, legacyPubkey: "c".repeat(64) }),
      save: vi.fn(),
      clear: vi.fn(),
    };
    const parts = createTentacleParts({ viewer: viewer as never, settingsStore: store });
    document.body.appendChild(parts.feedControl());
    await parts.ready;
    await flush();
    expect(viewer.getAttribute("pubkey")).toBeNull();
    parts.dispose();
    viewer.remove();
  });

  it("keeps a saved buzz feed off when buzz is disabled", async () => {
    const viewer = placeViewer();
    const store: SettingsStore = {
      load: () => ({ relays: [], positions: {}, feed: "buzz" as const }),
      save: vi.fn(),
      clear: vi.fn(),
    };
    const parts = createTentacleParts({
      viewer: viewer as never,
      settingsStore: store,
      buzzEnabled: false,
    });
    const feed = parts.feedControl();
    document.body.appendChild(feed);
    await parts.ready;
    await flush();
    expect(feed.shadowRoot?.querySelector('[value="buzz"]')).toBeNull();
    expect(viewer.getAttribute("feed")).toBeNull();
    parts.dispose();
    viewer.remove();
  });

  it("can be disposed and recreated around the same viewer", async () => {
    const viewer = placeViewer();
    const first = createTentacleParts({
      viewer: viewer as never,
      hasStorage: false,
      login: { launch: vi.fn() },
    });
    document.body.appendChild(first.relayControl());
    await first.ready;
    first.dispose();
    const second = createTentacleParts({
      viewer: viewer as never,
      hasStorage: false,
      login: { launch: vi.fn() },
    });
    expect(() => createTentacleParts({ hasStorage: false })).toThrow("only one");
    const relay = second.relayControl();
    document.body.appendChild(relay);
    await second.ready;
    await flush();
    const input = relay.shadowRoot?.querySelector(".addbox input") as HTMLInputElement;
    input.value = "wss://relay.example.com";
    relay.shadowRoot?.querySelector(".addbox ui-button")?.dispatchEvent(new CustomEvent("action"));
    await flush();
    expect(second.getState().relays).toEqual(["wss://relay.example.com"]);
    await second.clearLocalData();
    expect(second.getState().relays).toEqual([]);
    second.dispose();
    viewer.remove();
  });

  it("applies a pubkey given before ready and rejects invalid values", async () => {
    const viewer = placeViewer();
    const pubkey = "d".repeat(64);
    const parts = createTentacleParts({
      viewer: viewer as never,
      hasStorage: false,
      initialSettings: { relays: [], positions: {}, legacyPubkey: "e".repeat(64) },
      login: { launch: vi.fn() },
    });
    parts.applyPubkey(pubkey);
    expect(() => parts.applyPubkey("not-a-key")).toThrow("invalid pubkey");
    document.body.appendChild(parts.feedControl());
    await parts.ready;
    await flush();
    expect(viewer.getAttribute("pubkey")).toBe(pubkey);
    parts.dispose();
    viewer.remove();
  });

  it("syncs the theme to every part", async () => {
    const viewer = placeViewer();
    const parts = createTentacleParts({
      viewer: viewer as never,
      hasStorage: false,
      initialSettings: { relays: [], positions: {}, theme: "light" },
    });
    const feed = parts.feedControl();
    const theme = parts.themeControl();
    document.body.append(feed, theme);
    await parts.ready;
    await flush();
    expect(feed.shadowRoot?.querySelector(".hoststage")?.getAttribute("data-theme")).toBe("light");
    expect(theme.shadowRoot?.querySelector(".hoststage")?.getAttribute("data-theme")).toBe("light");
    expect(viewer.getAttribute("theme")).toBe("light");
    parts.dispose();
    viewer.remove();
  });

  it("does not revive an initial legacy key or an invalid saved key", async () => {
    const viewer = placeViewer();
    const parts = createTentacleParts({
      viewer: viewer as never,
      hasStorage: false,
      initialSettings: { relays: [], positions: {}, legacyPubkey: "f".repeat(64) },
    });
    document.body.appendChild(parts.feedControl());
    await parts.ready;
    await flush();
    expect(viewer.getAttribute("pubkey")).toBeNull();
    expect(parts.getState().pubkey).toBeNull();
    parts.dispose();
    const invalid = createTentacleParts({
      viewer: viewer as never,
      hasStorage: false,
      pubkeyStore: { load: () => "not-a-key", save: vi.fn() },
    });
    await invalid.ready;
    await flush();
    expect(viewer.getAttribute("pubkey")).toBeNull();
    expect(invalid.getState().pubkey).toBeNull();
    invalid.dispose();
    viewer.remove();
  });

  it("places each part popover at its default side and align", async () => {
    const viewer = placeViewer();
    const parts = createTentacleParts({ viewer: viewer as never, hasStorage: false });
    const placed = [
      [parts.feedControl(), "bottom", "start"],
      [parts.relayControl(), "bottom", "end"],
      [parts.themeControl(), "bottom", "end"],
      [parts.clearControl(), "top", "start"],
    ] as const;
    document.body.append(...placed.map(([el]) => el));
    await parts.ready;
    await flush();
    placed.forEach(([el, side, align]) => {
      const content = el.shadowRoot?.querySelector("ui-popover-content");
      expect(content?.getAttribute("side")).toBe(side);
      expect(content?.getAttribute("align")).toBe(align);
      expect(el.shadowRoot?.querySelector("ui-tooltip-content")?.getAttribute("side")).toBe(side);
    });
    parts.dispose();
    viewer.remove();
  });

  it("honours an explicit side and align for every part", async () => {
    const viewer = placeViewer();
    const parts = createTentacleParts({ viewer: viewer as never, hasStorage: false });
    const options = { side: "top", align: "end" } as const;
    const els = [
      parts.feedControl(options),
      parts.relayControl(options),
      parts.themeControl(options),
      parts.clearControl(options),
    ];
    document.body.append(...els);
    await parts.ready;
    await flush();
    els.forEach((el) => {
      const content = el.shadowRoot?.querySelector("ui-popover-content");
      expect(content?.getAttribute("side")).toBe("top");
      expect(content?.getAttribute("align")).toBe("end");
      expect(el.shadowRoot?.querySelector("ui-tooltip-content")?.getAttribute("side")).toBe("top");
    });
    expect(() => parts.feedControl({ side: "left" as never })).toThrow("invalid placement");
    parts.dispose();
    viewer.remove();
  });

  it("wires a viewer that appears after the parts are ready", async () => {
    const parts = createTentacleParts({
      hasStorage: false,
      initialSettings: {
        relays: [{ url: "wss://relay.example.com", on: true }],
        positions: {},
        theme: "light",
      },
    });
    document.body.appendChild(parts.relayControl());
    await parts.ready;
    await flush();
    const viewer = placeViewer();
    await flush();
    expect(viewer.getAttribute("theme")).toBe("light");
    expect(parts.getState().relays).toEqual(["wss://relay.example.com"]);
    parts.dispose();
    viewer.remove();
  });

  it("rejects a foreign viewer element without holding the page", async () => {
    const foreign = document.createElement("div");
    document.body.appendChild(foreign);
    expect(() => createTentacleParts({ viewer: foreign as never, hasStorage: false })).toThrow(
      "viewer must be a tentacle-viewer",
    );
    const viewer = placeViewer();
    const parts = createTentacleParts({ viewer: viewer as never, hasStorage: false });
    await parts.ready;
    parts.dispose();
    viewer.remove();
    foreign.remove();
  });

  it("clears the saved pubkey even when disposed while clearing", async () => {
    const viewer = placeViewer();
    const pubkey = "a".repeat(64);
    const save = vi.fn();
    let finishClear: () => void = () => {};
    const store: SettingsStore = {
      load: () => emptySettings(),
      save: vi.fn(),
      clear: () =>
        new Promise<void>((resolve) => {
          finishClear = resolve;
        }),
    };
    const parts = createTentacleParts({
      viewer: viewer as never,
      settingsStore: store,
      pubkeyStore: { load: () => pubkey, save },
    });
    await parts.ready;
    const clearing = parts.clearLocalData();
    await flush();
    parts.dispose();
    finishClear();
    await clearing;
    expect(save).toHaveBeenCalledWith(null);
    viewer.remove();
  });

  it("throws when the viewer element is already defined by another bundle", async () => {
    vi.resetModules();
    const fresh = await import("./parts");
    expect(() => fresh.createTentacleParts({ hasStorage: false })).toThrow("already defined");
  });
});
