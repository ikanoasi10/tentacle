// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installNappletStorage } from "./storage-bridge";
import type { NappletStorage } from "./types";

const origStorage = window.localStorage;

afterEach(() => {
  Object.defineProperty(window, "localStorage", { value: origStorage, configurable: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const calls: string[] = [];
  const storage: NappletStorage = {
    getItem: (k) => {
      calls.push(`get:${k}`);
      return Promise.resolve(data.get(k) ?? null);
    },
    setItem: (k, v) => {
      calls.push(`set:${k}`);
      data.set(k, v);
      return Promise.resolve();
    },
    removeItem: (k) => {
      calls.push(`remove:${k}`);
      data.delete(k);
      return Promise.resolve();
    },
    keys: () => Promise.resolve([...data.keys()]),
  };
  return { storage, data, calls };
}

describe("napplet storage bridge", () => {
  it("seeds the settings from the shell storage", async () => {
    const { storage } = fakeStorage({ "tentacle-settings": '{"theme":"light"}' });
    await installNappletStorage(storage);
    expect(localStorage.getItem("tentacle-settings")).toBe('{"theme":"light"}');
  });

  it("writes settings changes through to the shell storage", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { storage, data } = fakeStorage();
    await installNappletStorage(storage);
    localStorage.setItem("tentacle-settings", '{"theme":"dark"}');
    expect(data.has("tentacle-settings")).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(data.get("tentacle-settings")).toBe('{"theme":"dark"}');
    expect(warn).not.toHaveBeenCalled();
  });

  it("removes the shell copy when the settings are removed", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { storage, data, calls } = fakeStorage({ "tentacle-settings": "{}" });
    await installNappletStorage(storage);
    localStorage.removeItem("tentacle-settings");
    await vi.advanceTimersByTimeAsync(300);
    expect(data.has("tentacle-settings")).toBe(false);
    expect(calls).toContain("remove:tentacle-settings");
    expect(warn).not.toHaveBeenCalled();
  });

  it("serializes writes so a slow first write cannot overwrite a newer one", async () => {
    vi.useFakeTimers();
    const data = new Map<string, string>();
    const resolvers: (() => void)[] = [];
    const storage: NappletStorage = {
      getItem: () => Promise.resolve(null),
      setItem: (k, v) =>
        new Promise<void>((resolve) => {
          resolvers.push(() => {
            data.set(k, v);
            resolve();
          });
        }),
      removeItem: () => Promise.resolve(),
      keys: () => Promise.resolve([]),
    };
    await installNappletStorage(storage);
    localStorage.setItem("tentacle-settings", "old");
    await vi.advanceTimersByTimeAsync(300);
    localStorage.setItem("tentacle-settings", "new");
    await vi.advanceTimersByTimeAsync(300);
    expect(resolvers).toHaveLength(1);
    resolvers[0]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(resolvers).toHaveLength(2);
    resolvers[1]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(data.get("tentacle-settings")).toBe("new");
  });

  it("keeps other keys in memory only", async () => {
    vi.useFakeTimers();
    const { storage, calls } = fakeStorage();
    await installNappletStorage(storage);
    localStorage.setItem("something-else", "x");
    await vi.advanceTimersByTimeAsync(300);
    expect(calls.filter((c) => c.startsWith("set:"))).toEqual([]);
    expect(localStorage.getItem("something-else")).toBe("x");
  });

  it("falls back to memory only when the shell offers no storage", async () => {
    await installNappletStorage(undefined);
    localStorage.setItem("tentacle-settings", "{}");
    expect(localStorage.getItem("tentacle-settings")).toBe("{}");
  });

  it("warns when writing or removing the shell copy fails", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage: NappletStorage = {
      getItem: () => Promise.resolve(null),
      setItem: () => Promise.reject(new Error("full")),
      removeItem: () => Promise.reject(new Error("gone")),
      keys: () => Promise.resolve([]),
    };
    try {
      await installNappletStorage(storage);
      localStorage.setItem("tentacle-settings", "{}");
      await vi.advanceTimersByTimeAsync(300);
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to save settings",
        expect.objectContaining({ message: "full" }),
      );
      localStorage.removeItem("tentacle-settings");
      await vi.advanceTimersByTimeAsync(0);
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to save settings",
        expect.objectContaining({ message: "gone" }),
      );
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it("still installs a working store when the seed read fails", async () => {
    const storage: NappletStorage = {
      getItem: () => Promise.reject(new Error("no")),
      setItem: () => Promise.resolve(),
      removeItem: () => Promise.resolve(),
      keys: () => Promise.resolve([]),
    };
    await installNappletStorage(storage);
    localStorage.setItem("tentacle-settings", "{}");
    expect(localStorage.getItem("tentacle-settings")).toBe("{}");
  });
});
