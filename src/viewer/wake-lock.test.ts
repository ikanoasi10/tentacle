// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepScreenAwake } from "./wake-lock";

const flush = () => new Promise((r) => setTimeout(r, 0));

function fakeSentinel() {
  let onRelease: (() => void) | null = null;
  return {
    release: vi.fn(async () => {}),
    addEventListener: (_type: string, fn: () => void) => {
      onRelease = fn;
    },
    fireRelease: () => onRelease?.(),
  };
}

function stubWakeLock(request: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, "wakeLock", {
    value: { request },
    configurable: true,
  });
}

describe("keepScreenAwake", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, "wakeLock");
  });

  it("does nothing when the API is unsupported", () => {
    const stop = keepScreenAwake();
    expect(() => stop()).not.toThrow();
  });

  it("requests a screen wake lock and releases it on stop", async () => {
    const sentinel = fakeSentinel();
    const request = vi.fn(async () => sentinel);
    stubWakeLock(request);
    const stop = keepScreenAwake();
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("screen");
    stop();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it("re-acquires after the system releases the lock while visible", async () => {
    const first = fakeSentinel();
    const second = fakeSentinel();
    const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    stubWakeLock(request);
    const stop = keepScreenAwake();
    await flush();
    first.fireRelease();
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    stop();
    expect(second.release).toHaveBeenCalledTimes(1);
  });

  it("survives a rejected request", async () => {
    const request = vi.fn(async () => {
      throw new Error("not allowed");
    });
    stubWakeLock(request);
    const stop = keepScreenAwake();
    await flush();
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    expect(() => stop()).not.toThrow();
  });
});
