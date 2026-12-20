// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { flush } from "../test-helpers";
import { installJsdomStubs } from "../viewer/test-stubs";
import {
  defineTentacleHost,
  emptySettings,
  fetchReadRelays,
  hostInternal,
  localSettingsStore,
  onRelays,
  parseSettings,
  serializeSettings,
  type SettingsStore,
  type TentacleHost,
} from "./entry";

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

describe("auxiliary host kit entry", () => {
  it("exports the settings and relay helpers a host is assembled from", () => {
    const settings = emptySettings();
    settings.relays = [
      { url: "wss://relay-a.example.com", on: true },
      { url: "wss://relay-b.example.com", on: false },
    ];
    expect(onRelays(settings)).toEqual(["wss://relay-a.example.com"]);
    expect(parseSettings(serializeSettings(settings)).settings.relays).toEqual(settings.relays);
    expect(localSettingsStore).toBeDefined();
    expect(fetchReadRelays).toBeTypeOf("function");
  });

  it("defines a host with corner chrome and a login the page supplies", async () => {
    const store: SettingsStore = {
      load: () => emptySettings(),
      save: vi.fn(),
      clear: vi.fn(),
    };
    const launch = vi.fn();
    defineTentacleHost(
      { settingsStore: store, hasStorage: true, login: { launch } },
      "tentacle-host-kit",
    );
    const el = document.createElement("tentacle-host-kit") as TentacleHost;
    document.body.appendChild(el);
    await flush();
    const root = el.shadowRoot;
    expect(root?.querySelector("tentacle-viewer")).not.toBeNull();
    expect(root?.querySelector(".feedbar ui-popover")).not.toBeNull();
    expect(root?.querySelector(".themebar ui-popover")).not.toBeNull();
    expect(root?.querySelector(".toolbar .toolbtn")).not.toBeNull();

    const pubkey = "a".repeat(64);
    hostInternal(el)?.applyPubkey(pubkey);
    await flush();
    const viewer = root?.querySelector("tentacle-viewer") as HTMLElement;
    expect(viewer.getAttribute("pubkey")).toBe(pubkey);
    el.remove();
  });
});
