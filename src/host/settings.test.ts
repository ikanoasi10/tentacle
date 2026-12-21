import { afterEach, describe, expect, it, vi } from "vitest";

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}
Object.defineProperty(globalThis, "Storage", { configurable: true, value: MemoryStorage });
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: new MemoryStorage(),
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(SETTINGS_KEY);
});

import { SETTINGS_KEY } from "../constants";
import { feedMode, isFollowFeed, onRelays, type ViewerState } from "../viewer/state";
import {
  emptySettings,
  localSettingsStore,
  memorySettingsStore,
  parseSettings,
  serializeSettings,
  type Settings,
} from "./settings";

const load = (): Settings => localSettingsStore.load() as Settings;
const stored = (): Record<string, unknown> =>
  JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Record<string, unknown>;

describe("emptySettings", () => {
  it("starts with no relays and no positions", () => {
    expect(emptySettings()).toEqual({ relays: [], positions: {} });
    expect(emptySettings()).not.toBe(emptySettings());
  });
});

describe("parseSettings dataSaver", () => {
  it("keeps a stored true and drops anything else", () => {
    expect(parseSettings(JSON.stringify({ relays: [], dataSaver: true })).settings.dataSaver).toBe(
      true,
    );
    expect(
      parseSettings(JSON.stringify({ relays: [], dataSaver: "yes" })).settings.dataSaver,
    ).toBeUndefined();
    expect(parseSettings(null).settings.dataSaver).toBeUndefined();
  });
});

describe("parseSettings relays", () => {
  it("resets to defaults when stored settings do not match the current shape", () => {
    for (const raw of [
      null,
      "not json",
      JSON.stringify({ relays: ["wss://a.example.com"], removed: [], theme: "dark" }),
      JSON.stringify({ relays: [{ url: "wss://a.example.com" }], theme: "dark" }),
      JSON.stringify({ relays: [{ url: 42, on: true }], theme: "dark" }),
      JSON.stringify({ theme: "dark" }),
    ]) {
      expect(parseSettings(raw)).toEqual({ settings: { relays: [], positions: {} }, scrub: false });
    }
  });

  it("keeps valid entries and drops invalid and duplicate ones", () => {
    const { settings, scrub } = parseSettings(
      JSON.stringify({
        relays: [
          { url: "wss://a.example.com", on: true },
          { url: "wss://b.example.com", on: false },
          { url: "wss://a.example.com", on: false },
          { url: "https://c.example.com", on: true },
        ],
      }),
    );
    expect(scrub).toBe(false);
    expect(settings.relays).toEqual([
      { url: "wss://a.example.com", on: true },
      { url: "wss://b.example.com", on: false },
    ]);
    expect(onRelays(settings)).toEqual(["wss://a.example.com"]);
  });

  it("flags unknown fields for scrubbing and drops them", () => {
    const { settings, scrub } = parseSettings(
      JSON.stringify({ relays: [], positions: {}, followees: ["a".repeat(64)], unknown: 1 }),
    );
    expect(scrub).toBe(true);
    expect(settings).not.toHaveProperty("followees");
    expect(settings).not.toHaveProperty("unknown");
  });
});

describe("serializeSettings", () => {
  it("saves relays, feed, theme and dataSaver without pubkey or followees", () => {
    const settings: Settings = {
      relays: [{ url: "wss://user.example.com", on: true }],
      positions: { "wss://user.example.com": { x: 1, y: 2 } },
      pubkey: "a".repeat(64),
      legacyPubkey: "b".repeat(64),
      followees: ["c".repeat(64)],
      feed: "follow",
      theme: "dark",
      customTheme: { bg: "#000000", surface: "#111111", accent: "#222222" },
      dataSaver: true,
    };
    const out = JSON.parse(serializeSettings(settings)) as Record<string, unknown>;
    expect(out).toEqual({
      relays: settings.relays,
      positions: settings.positions,
      feed: "follow",
      theme: "dark",
      customTheme: settings.customTheme,
      dataSaver: true,
    });
    expect(out).not.toHaveProperty("pubkey");
    expect(out).not.toHaveProperty("legacyPubkey");
    expect(out).not.toHaveProperty("followees");
  });

  it("does not persist positions for relays that are not in the set", () => {
    const out = JSON.parse(
      serializeSettings({
        relays: [{ url: "wss://host.example.com", on: true }],
        positions: {
          "wss://host.example.com": { x: 1, y: 1 },
          "wss://user.example.com": { x: 2, y: 2 },
        },
      }),
    ) as Record<string, unknown>;
    expect(out.positions).toEqual({ "wss://host.example.com": { x: 1, y: 1 } });
  });

  it("round-trips through parseSettings", () => {
    const settings: Settings = {
      relays: [{ url: "wss://a.example.com", on: false }],
      positions: { "wss://a.example.com": { x: 3, y: 4 } },
      feed: "buzz",
      theme: "light",
      dataSaver: true,
    };
    expect(parseSettings(serializeSettings(settings))).toEqual({ settings, scrub: false });
  });
});

describe("parseSettings pubkey and positions", () => {
  it("never loads a saved pubkey as the current key, and drops invalid positions", () => {
    const { settings } = parseSettings(
      JSON.stringify({
        relays: [],
        pubkey: "not-a-key",
        positions: { "wss://a.example.com": { x: 1, y: 2 }, "wss://b.example.com": { x: "no" } },
      }),
    );
    expect(settings.pubkey).toBeUndefined();
    expect(settings.legacyPubkey).toBeUndefined();
    expect(settings.positions).toEqual({ "wss://a.example.com": { x: 1, y: 2 } });

    expect(
      parseSettings(
        JSON.stringify({
          relays: [],
          positions: {},
          pubkey: "a".repeat(64),
          feed: "buzz",
          theme: "dark",
          customTheme: { bg: "#000000", surface: "#111111", accent: "#222222" },
          dataSaver: true,
        }),
      ).scrub,
    ).toBe(false);
    const pk = "a".repeat(64);
    const migrated = parseSettings(JSON.stringify({ relays: [], pubkey: pk })).settings;
    expect(migrated.pubkey).toBeUndefined();
    expect(migrated.legacyPubkey).toBe(pk);
  });

  it("drops non-object positions", () => {
    expect(parseSettings(JSON.stringify({ relays: [], positions: 42 })).settings.positions).toEqual(
      {},
    );
    expect(
      parseSettings(JSON.stringify({ relays: [], positions: { "wss://a.example.com": null } }))
        .settings.positions,
    ).toEqual({});
  });
});

describe("parseSettings feed and theme", () => {
  it("keeps follow and buzz, migrates the legacy recommend value, drops anything else", () => {
    const feedOf = (feed: unknown) =>
      parseSettings(JSON.stringify({ relays: [], feed })).settings.feed;
    expect(feedOf("buzz")).toBe("buzz");
    expect(feedOf("recommend")).toBe("buzz");
    expect(feedOf("follow")).toBe("follow");
    expect(feedOf("public")).toBeUndefined();
    expect(feedOf(42)).toBeUndefined();

    const withRelays = parseSettings(
      JSON.stringify({
        relays: [{ url: "wss://relay.example.com", on: true }],
        feed: "recommend",
      }),
    ).settings;
    expect(withRelays.relays).toEqual([{ url: "wss://relay.example.com", on: true }]);
  });

  it("keeps known themes and a valid custom theme, drops anything else", () => {
    const themeOf = (theme: unknown) =>
      parseSettings(JSON.stringify({ relays: [], theme })).settings.theme;
    expect(themeOf("light")).toBe("light");
    expect(themeOf("dark")).toBe("dark");
    expect(themeOf("custom")).toBe("custom");
    expect(themeOf("sepia")).toBeUndefined();

    const customTheme = { bg: "#000000", surface: "#111111", accent: "#222222" };
    expect(parseSettings(JSON.stringify({ relays: [], customTheme })).settings.customTheme).toEqual(
      customTheme,
    );
    expect(
      parseSettings(JSON.stringify({ relays: [], customTheme: { bg: "red" } })).settings
        .customTheme,
    ).toBeUndefined();
  });

  it("ignores a legacy recommendSeen field instead of saving it back", () => {
    const { settings, scrub } = parseSettings(
      JSON.stringify({ relays: [], recommendSeen: ["a".repeat(64)] }),
    );
    expect(settings).not.toHaveProperty("recommendSeen");
    expect(scrub).toBe(true);
  });
});

describe("feedMode", () => {
  it("is the single place that decides the current feed", () => {
    const base: ViewerState = { relays: [], positions: {} };
    const pk = "a".repeat(64);
    expect(feedMode(base, true)).toBe("public");
    expect(feedMode(base, false)).toBe("public");
    expect(feedMode({ ...base, feed: "follow", pubkey: pk }, true)).toBe("follow");
    expect(feedMode({ ...base, feed: "follow", pubkey: pk }, false)).toBe("follow");
    expect(feedMode({ ...base, feed: "buzz" }, true)).toBe("buzz");
    expect(feedMode({ ...base, feed: "buzz" }, false)).toBe("public");
  });

  it("offers follow only with a pubkey", () => {
    const base: ViewerState = { relays: [], positions: {} };
    expect(feedMode({ ...base, feed: "follow" }, true)).toBe("public");
    expect(feedMode({ ...base, feed: "follow" }, false)).toBe("public");
    expect(feedMode({ ...base, feed: "follow", pubkey: "a".repeat(64) }, false)).toBe("follow");
  });

  it("isFollowFeed only matches the follow feed", () => {
    const base: ViewerState = { relays: [], positions: {} };
    expect(isFollowFeed(base)).toBe(false);
    expect(isFollowFeed({ ...base, feed: "follow" })).toBe(true);
    expect(isFollowFeed({ ...base, feed: "buzz" })).toBe(false);
  });
});

describe("memorySettingsStore", () => {
  it("starts empty, keeps saved settings, and clears back to empty", () => {
    const store = memorySettingsStore();
    expect(store.load()).toEqual({ relays: [], positions: {} });
    const settings: Settings = {
      relays: [{ url: "wss://a.example.com", on: true }],
      positions: {},
      feed: "buzz",
    };
    store.save(settings);
    expect(store.load()).toBe(settings);
    void store.clear();
    expect(store.load()).toEqual({ relays: [], positions: {} });
    expect(store.load()).not.toBe(settings);
  });

  it("keeps each store independent", () => {
    const a = memorySettingsStore();
    const b = memorySettingsStore();
    a.save({ relays: [{ url: "wss://a.example.com", on: true }], positions: {} });
    expect(b.load()).toEqual({ relays: [], positions: {} });
  });
});

describe("localSettingsStore", () => {
  it("loads empty settings when nothing is stored", () => {
    expect(load()).toEqual({ relays: [], positions: {} });
  });

  it("saves and reloads settings, and clears them", () => {
    localSettingsStore.save({
      relays: [{ url: "wss://a.example.com", on: true }],
      positions: {},
      pubkey: "a".repeat(64),
      feed: "buzz",
    });
    expect(stored()).not.toHaveProperty("pubkey");
    expect(load().relays).toEqual([{ url: "wss://a.example.com", on: true }]);
    expect(load().feed).toBe("buzz");
    void localSettingsStore.clear();
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull();
    expect(load()).toEqual({ relays: [], positions: {} });
  });

  it("scrubs legacy followees and unknown fields on load", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ relays: [], positions: {}, followees: ["a".repeat(64)], unknown: 1 }),
    );
    load();
    expect(warn).not.toHaveBeenCalled();
    expect(stored()).not.toHaveProperty("followees");
    expect(stored()).not.toHaveProperty("unknown");
  });

  it("does not rewrite stored settings when nothing needs scrubbing", () => {
    const raw = JSON.stringify({
      relays: [{ url: "wss://a.example.com/", on: true }],
      positions: {},
    });
    localStorage.setItem(SETTINGS_KEY, raw);
    expect(load().relays).toEqual([{ url: "wss://a.example.com", on: true }]);
    expect(localStorage.getItem(SETTINGS_KEY)).toBe(raw);
  });

  it("warns on the first failed scrub save after a fresh load", async () => {
    vi.resetModules();
    const fresh = await import("./settings");
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], positions: {}, unknown: 1 }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      void fresh.localSettingsStore.load();
      void fresh.localSettingsStore.load();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
      vi.resetModules();
    }
  });

  it("warns and keeps the loaded settings when scrubbing cannot be saved", () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        relays: [{ url: "wss://a.example.com", on: true }],
        positions: {},
        unknown: 1,
      }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const original = Storage.prototype.setItem;
    const state = { fail: true };
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (state.fail) throw new Error("quota");
      return original.call(this, key, value);
    });
    try {
      expect(load().relays).toEqual([{ url: "wss://a.example.com", on: true }]);
      load();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to save settings",
        expect.objectContaining({ message: "quota" }),
      );
      state.fail = false;
      load();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(stored()).not.toHaveProperty("unknown");
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], positions: {}, unknown: 1 }));
      state.fail = true;
      load();
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      setItem.mockRestore();
      warn.mockRestore();
    }
  });

  it("exposes a pre-migration pubkey as legacyPubkey and does not save it back", () => {
    const pk = "c".repeat(64);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], positions: {}, pubkey: pk }));
    const loaded = load();
    expect(loaded.pubkey).toBeUndefined();
    expect(loaded.legacyPubkey).toBe(pk);
    expect(localSettingsStore.save({ ...loaded, pubkey: "d".repeat(64) })).toBe(true);
    expect(stored()).not.toHaveProperty("pubkey");
    expect(stored()).not.toHaveProperty("legacyPubkey");
    expect(load().legacyPubkey).toBeUndefined();
  });

  it("warns instead of throwing when saving or clearing fails", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(localSettingsStore.save(emptySettings())).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      "tentacle-viewer: failed to save settings",
      expect.objectContaining({ message: "quota" }),
    );
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => localSettingsStore.clear()).not.toThrow();
    expect(warn).toHaveBeenCalledWith(
      "tentacle-viewer: failed to delete saved settings",
      expect.objectContaining({ message: "denied" }),
    );
  });

  it("loads empty settings when reading storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(load()).toEqual({ relays: [], positions: {} });
  });
});

describe("parseSettings shape guards", () => {
  it("rejects relay entries that are not objects with string url and boolean on", () => {
    for (const relays of [
      [null],
      ["wss://r.example.com"],
      [{ url: 1, on: true }],
      [{ url: "wss://r.example.com", on: "yes" }],
    ]) {
      expect(parseSettings(JSON.stringify({ relays, positions: {} })).settings).toEqual(
        emptySettings(),
      );
    }
  });

  it("drops positions that are not objects with finite coordinates", () => {
    const parsed = parseSettings(
      JSON.stringify({
        relays: [{ url: "wss://r.example.com", on: true }],
        positions: {
          "wss://r.example.com": { x: 0.5, y: 0.25 },
          "wss://a.example.com": null,
          "wss://b.example.com": "here",
          "wss://c.example.com": { x: "0.5", y: 0.25 },
        },
      }),
    );
    expect(parsed.settings.positions).toEqual({ "wss://r.example.com": { x: 0.5, y: 0.25 } });
    expect(parsed.settings.relays).toEqual([{ url: "wss://r.example.com", on: true }]);
    for (const positions of [null, "here", 1]) {
      expect(parseSettings(JSON.stringify({ relays: [], positions })).settings.positions).toEqual(
        {},
      );
    }
  });
});
