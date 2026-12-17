// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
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

if (!customElements.get("tentacle-viewer")) {
  class ForeignViewer extends HTMLElement {}
  customElements.define("tentacle-viewer", ForeignViewer);
}

const memoryStore: SettingsStore = {
  load: () => emptySettings(),
  save: () => {},
  clear: () => {},
};

defineHost(
  {
    settingsStore: memoryStore,
    initialSettings: emptySettings(),
    hasStorage: false,
  },
  undefined,
  "tentacle-host-foreign",
);

describe("host with a foreign tentacle-viewer element", () => {
  it("reports that the host is not wired instead of failing silently", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const el = document.createElement("tentacle-host-foreign");
      document.body.appendChild(el);
      await flush();
      expect(el.shadowRoot?.querySelector("tentacle-viewer")).not.toBeNull();
      expect(el.shadowRoot?.querySelector(".hoststage")).not.toBeNull();
      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        "tentacle-host: tentacle-viewer is not a Tentacle viewer; host is not wired",
      );
      el.remove();
    } finally {
      error.mockRestore();
    }
  });
});
