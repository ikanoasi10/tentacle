// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { nappletFlavor } from "../napplet/flavor";
import { installJsdomStubs } from "./test-stubs";
import { defineViewer } from "./viewer";

installJsdomStubs();
window.matchMedia = (q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as MediaQueryList;

defineViewer(nappletFlavor());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("hosted mode", () => {
  it("shows no relay-settings hint on the empty stage", async () => {
    const el = document.createElement("tentacle-viewer");
    document.body.appendChild(el);
    await sleep(50);
    const stage = el.shadowRoot?.querySelector(".stage");
    expect(stage?.classList.contains("hosted")).toBe(true);
    expect(el.shadowRoot?.querySelector(".hint")?.textContent).toBe("");
    el.remove();
  });
});
