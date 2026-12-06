// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { browserFlavor } from "./browser-flavor";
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

defineViewer({
  ...browserFlavor,
  bootReady: new Promise((resolve) => setTimeout(resolve, 2000)),
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(cond: () => boolean, timeout = 8000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await sleep(100);
  }
}

describe("boot screen readiness", () => {
  it("stays up until the flavor readiness settles", async () => {
    const el = document.createElement("tentacle-viewer");
    const start = Date.now();
    document.body.appendChild(el);
    expect(el.shadowRoot?.querySelector(".boot")).not.toBeNull();
    await waitFor(() => !el.shadowRoot?.querySelector(".boot"));
    expect(Date.now() - start).toBeGreaterThanOrEqual(1800);
    el.remove();
  });
});
