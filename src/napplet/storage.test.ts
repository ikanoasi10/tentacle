// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptySettings } from "../host/settings";
import { nappletSettingsStore } from "./storage";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("napplet settings store", () => {
  it("loads empty settings without storage and ignores saves", async () => {
    const { store, flush } = nappletSettingsStore(undefined);
    expect(await store.load()).toEqual(emptySettings());
    store.save(emptySettings());
    await flush();
  });

  it("debounces saves, scrubs on load, and clears immediately", async () => {
    vi.useFakeTimers();
    const data = new Map<string, string>([
      ["tentacle-settings", JSON.stringify({ relays: [], positions: {}, followees: ["x"] })],
    ]);
    const set = vi.fn(async (k: string, v: string) => void data.set(k, v));
    const remove = vi.fn(async (k: string) => void data.delete(k));
    const { store } = nappletSettingsStore({
      getItem: async (k: string) => data.get(k) ?? null,
      setItem: set,
      removeItem: remove,
    } as never);
    expect(await store.load()).toEqual(emptySettings());
    const settings = emptySettings();
    settings.relays = [{ url: "wss://r.example.com", on: true }];
    store.save(settings);
    store.save(settings);
    expect(set).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(set).toHaveBeenCalledTimes(1);
    expect(data.get("tentacle-settings")).toContain("r.example.com");
    await store.clear();
    expect(remove).toHaveBeenCalledWith("tentacle-settings");
    expect(data.has("tentacle-settings")).toBe(false);
  });

  it("warns instead of throwing when storage fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { store, flush } = nappletSettingsStore({
      getItem: async () => {
        throw new Error("denied");
      },
      setItem: async () => {
        throw new Error("quota");
      },
      removeItem: async () => {
        throw new Error("denied");
      },
    } as never);
    expect(await store.load()).toEqual(emptySettings());
    store.save(emptySettings());
    await flush();
    await store.clear();
    expect(warn).toHaveBeenCalled();
  });
});
