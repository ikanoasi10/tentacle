// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { t } from "../core/i18n";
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

defineViewer();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(cond: () => boolean, timeout = 6000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await sleep(100);
  }
}

describe("boot screen", () => {
  it("shows the icon and an egg message, then goes away", async () => {
    const el = document.createElement("tentacle-viewer");
    document.body.appendChild(el);
    const boot = el.shadowRoot?.querySelector(".boot");
    expect(boot).not.toBeNull();
    expect(boot?.querySelector("img")).not.toBeNull();
    expect(t().eggMessages).toContain(boot?.querySelector(".bootmsg")?.textContent);
    await waitFor(() => !el.shadowRoot?.querySelector(".boot"));
    el.remove();
  });

  it("does not come back when the element reconnects", async () => {
    const el = document.createElement("tentacle-viewer");
    document.body.appendChild(el);
    await waitFor(() => !el.shadowRoot?.querySelector(".boot"));
    el.remove();
    document.body.appendChild(el);
    await sleep(150);
    expect(el.shadowRoot?.querySelector(".boot")).toBeNull();
    el.remove();
  });
});
