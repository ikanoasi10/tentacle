// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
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
