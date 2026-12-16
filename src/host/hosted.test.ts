// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { flush } from "../test-helpers";
import { installJsdomStubs } from "../viewer/test-stubs";
import { defineHost } from "./host";
import { emptySettings, type SettingsStore } from "./settings";

installJsdomStubs();
window.matchMedia = (q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as MediaQueryList;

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
    expect(el.shadowRoot?.querySelector(".hint")?.textContent).toBe("");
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
    const viewer = root?.querySelector("tentacle-viewer") as unknown as { relays: string[] };
    expect(viewer.relays).toEqual(["wss://example.com?a=1,2"]);
    expect(viewer.shadowRoot?.querySelector(".aboutbtn")).not.toBeNull();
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
});
