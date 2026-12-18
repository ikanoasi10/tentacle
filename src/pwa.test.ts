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

describe("service worker navigation cache", () => {
  async function navigate(ok: boolean) {
    const handlers = new Map<string, (event: never) => void>();
    const put = vi.fn(async () => {});
    const selfStub = {
      addEventListener: (type: string, fn: never) => handlers.set(type, fn),
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn() },
      location: { origin: "https://example.com" },
    };
    const cachesStub = {
      keys: async () => [],
      delete: async () => true,
      open: async () => ({ addAll: async () => {}, put }),
      match: async () => undefined,
    };
    const response = { ok, clone: () => response };
    const fetchStub = vi.fn(async () => response);
    const code = readFileSync("public/sw.js", "utf8");
    new Function("self", "caches", "fetch", code)(selfStub, cachesStub, fetchStub);
    let responded: Promise<unknown> = Promise.resolve();
    const request = { method: "GET", mode: "navigate", url: "https://example.com/" };
    handlers.get("fetch")?.({
      request,
      respondWith: (p: Promise<unknown>) => {
        responded = p;
      },
    } as never);
    await expect(responded).resolves.toBe(response);
    await Promise.resolve();
    await Promise.resolve();
    return put;
  }

  it("caches a successful navigation response", async () => {
    const put = await navigate(true);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][0]).toBe("./index.html");
  });

  it("does not cache an error navigation response", async () => {
    const put = await navigate(false);
    expect(put).not.toHaveBeenCalled();
  });
});
