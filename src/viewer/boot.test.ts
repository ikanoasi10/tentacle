// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { BOOT_MAX_MS } from "../constants";
import { t } from "../core/i18n";
import { startBootScreen } from "./boot";
import { installJsdomStubs } from "./test-stubs";
import { defineViewer } from "./viewer";
import { sleep } from "../test-helpers";

installJsdomStubs();
window.matchMedia = (q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as MediaQueryList;

defineViewer();

async function waitFor(cond: () => boolean, timeout = 6000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await sleep(100);
  }
}

function bootFixture(): ShadowRoot {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<div class="boot"><img alt="" /><div class="bootmsg"></div></div>`;
  return root;
}

describe("boot screen", () => {
  it("shows the icon without a message, then goes away", async () => {
    const el = document.createElement("tentacle-viewer");
    document.body.appendChild(el);
    const boot = el.shadowRoot?.querySelector(".boot");
    expect(boot).not.toBeNull();
    expect(boot?.querySelector("img")).not.toBeNull();
    expect(boot?.querySelector(".bootmsg")?.textContent).toBe("");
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

  it("reveals a message only when the boot drags on", async () => {
    const root = bootFixture();
    const boot = startBootScreen(root);
    boot.finish(new Promise(() => {}));
    const msg = () => root.querySelector(".bootmsg")?.textContent;
    await sleep(1000);
    expect(msg()).toBe("");
    await sleep(1300);
    expect(t().loadingMessages).toContain(msg());
    expect(root.querySelector(".bootmsg")?.classList.contains("on")).toBe(true);
    boot.stop();
  });

  it("reports the moment it starts hiding", async () => {
    const root = bootFixture();
    let hides = 0;
    const boot = startBootScreen(root, () => {
      hides += 1;
      expect(root.querySelector(".boot")?.classList.contains("done")).toBe(false);
    });
    boot.finish(Promise.resolve());
    await waitFor(() => hides === 1);
    expect(root.querySelector(".boot")?.classList.contains("done")).toBe(true);
    boot.stop();
  });

  it("does not hide after stop, even if readiness settles later", async () => {
    const root = bootFixture();
    const boot = startBootScreen(root);
    let settle = () => {};
    boot.finish(new Promise<void>((resolve) => (settle = resolve)));
    boot.stop();
    settle();
    await sleep(1500);
    expect(root.querySelector(".boot")).not.toBeNull();
    expect(root.querySelector(".boot")?.classList.contains("done")).toBe(false);
  });

  it(
    "goes away at the cap even if readiness never settles",
    async () => {
      const root = bootFixture();
      const boot = startBootScreen(root);
      boot.finish(new Promise(() => {}));
      await waitFor(() => !root.querySelector(".boot"), BOOT_MAX_MS + 2000);
    },
    BOOT_MAX_MS + 5000,
  );
});
