// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { registerServiceWorker } from "./pwa";

function stubServiceWorker() {
  const register = vi.fn(async () => ({}));
  Object.defineProperty(navigator, "serviceWorker", {
    value: { register },
    configurable: true,
  });
  return register;
}

describe("registerServiceWorker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  it("registers the service worker on window load when enabled", () => {
    const register = stubServiceWorker();
    const onLoad = vi.spyOn(window, "addEventListener");
    registerServiceWorker(true);
    const cb = onLoad.mock.calls.find(([type]) => type === "load")?.[1] as (() => void) | undefined;
    expect(cb).toBeTypeOf("function");
    cb?.();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith("./sw.js");
  });

  it("does nothing when disabled", () => {
    const register = stubServiceWorker();
    const onLoad = vi.spyOn(window, "addEventListener");
    registerServiceWorker(false);
    expect(onLoad).not.toHaveBeenCalledWith("load", expect.anything());
    expect(register).not.toHaveBeenCalled();
  });

  it("does nothing when service workers are unsupported", () => {
    const onLoad = vi.spyOn(window, "addEventListener");
    registerServiceWorker(true);
    expect(onLoad).not.toHaveBeenCalledWith("load", expect.anything());
  });
});

describe("service worker cache cleanup", () => {
  it("deletes only old Tentacle caches on activate, not other same-origin caches", async () => {
    const handlers = new Map<
      string,
      (event: { waitUntil: (p: Promise<unknown>) => void }) => void
    >();
    const deleted: string[] = [];
    const selfStub = {
      addEventListener: (type: string, fn: never) => handlers.set(type, fn),
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn() },
      location: { origin: "https://example.com" },
    };
    const cachesStub = {
      keys: async () => ["tentacle-shell-v1", "tentacle-shell-v0", "host-app-cache"],
      delete: async (key: string) => {
        deleted.push(key);
        return true;
      },
      open: async () => ({ addAll: async () => {}, put: async () => {} }),
      match: async () => undefined,
    };
    const code = readFileSync("public/sw.js", "utf8");
    new Function("self", "caches", code)(selfStub, cachesStub);
    let waited: Promise<unknown> = Promise.resolve();
    handlers.get("activate")?.({
      waitUntil: (p) => {
        waited = p;
      },
    });
    await waited;
    expect(deleted).toEqual(["tentacle-shell-v0"]);
  });
});
