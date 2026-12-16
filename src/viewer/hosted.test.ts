// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { nappletFlavor } from "../napplet/flavor";
import { installJsdomStubs } from "./test-stubs";
import { defineViewer } from "./viewer";
import { flush } from "../test-helpers";

installJsdomStubs();
window.matchMedia = (q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as MediaQueryList;

defineViewer(nappletFlavor());

describe("hosted mode", () => {
  it("shows no relay-settings hint on the empty stage", async () => {
    const el = document.createElement("tentacle-viewer");
    document.body.appendChild(el);
    await flush();
    const stage = el.shadowRoot?.querySelector(".stage");
    expect(stage?.classList.contains("hosted")).toBe(true);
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

  it("never rings the relay button in hosted mode", async () => {
    const el = document.createElement("tentacle-viewer");
    document.body.appendChild(el);
    await flush();
    expect(el.shadowRoot?.querySelector(".toolbar .toolbtn")?.classList.contains("attention")).toBe(
      false,
    );
    el.remove();
  });

  it("connects with a multi-word stage class when the shell offers storage", async () => {
    (window as { napplet?: unknown }).napplet = {
      relay: {
        subscribe: () => ({ close() {} }),
        query: () => Promise.resolve([]),
      },
      storage: {
        getItem: () => Promise.resolve(null),
        setItem: () => Promise.resolve(),
        removeItem: () => Promise.resolve(),
        keys: () => Promise.resolve([]),
      },
    };
    defineViewer(nappletFlavor(), "tentacle-viewer-stored");
    const el = document.createElement("tentacle-viewer-stored");
    document.body.appendChild(el);
    await flush();
    const stage = el.shadowRoot?.querySelector(".stage");
    expect(stage?.classList.contains("hosted")).toBe(true);
    expect(stage?.classList.contains("stored")).toBe(true);
    expect(el.shadowRoot?.querySelector(".bombbtn")).not.toBeNull();
    el.remove();
    delete (window as { napplet?: unknown }).napplet;
  });
});
