// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
});

import { SETTINGS_KEY } from "../constants";
import {
  feedMode,
  followAvailable,
  isFollowFeed,
  loadSettings,
  onRelays,
  persistedSettings,
} from "./settings";

describe("loadSettings dataSaver", () => {
  it("keeps a stored true and drops anything else", () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], dataSaver: true }));
    expect(loadSettings().dataSaver).toBe(true);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], dataSaver: "yes" }));
    expect(loadSettings().dataSaver).toBeUndefined();
    localStorage.removeItem(SETTINGS_KEY);
    expect(loadSettings().dataSaver).toBeUndefined();
  });
});

describe("loadSettings relays", () => {
  it("resets to defaults when stored settings do not match the current shape", () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ relays: ["wss://a.example.com"], removed: [], theme: "dark" }),
    );
    expect(loadSettings()).toEqual({ relays: [], positions: {} });
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ relays: [{ url: "wss://a.example.com" }], theme: "dark" }),
    );
    expect(loadSettings()).toEqual({ relays: [], positions: {} });
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ relays: [{ url: 42, on: true }], theme: "dark" }),
    );
    expect(loadSettings()).toEqual({ relays: [], positions: {} });
  });

  it("keeps valid entries and drops invalid and duplicate ones", () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        relays: [
          { url: "wss://a.example.com", on: true },
          { url: "wss://b.example.com", on: false },
          { url: "wss://a.example.com", on: false },
          { url: "https://c.example.com", on: true },
        ],
      }),
    );
    const s = loadSettings();
    expect(s.relays).toEqual([
      { url: "wss://a.example.com", on: true },
      { url: "wss://b.example.com", on: false },
    ]);
    expect(onRelays(s)).toEqual(["wss://a.example.com"]);
  });
});

describe("persistedSettings", () => {
  it("keeps stored values for host-provided fields", () => {
    const settings = {
      relays: [{ url: "wss://host.example.com", on: true }],
      positions: {},
      pubkey: "a".repeat(64),
      theme: "dark",
    };
    const stored = {
      relays: [{ url: "wss://user.example.com", on: true }],
      positions: {},
      pubkey: "b".repeat(64),
      theme: "light",
    };
    const out = persistedSettings(
      settings,
      { relays: settings.relays, theme: settings.theme },
      stored,
    );
    expect(out.relays).toEqual(stored.relays);
    expect(out.pubkey).toBeUndefined();
    expect(out.theme).toBe(stored.theme);
  });

  it("saves current values without host config", () => {
    const settings = { relays: [{ url: "wss://user.example.com", on: true }], positions: {} };
    expect(persistedSettings(settings, {}, { relays: [], positions: {} }).relays).toEqual(
      settings.relays,
    );
  });
});

describe("loadSettings pubkey and positions", () => {
  it("never loads a saved pubkey, and drops invalid positions", () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        relays: [],
        pubkey: "not-a-key",
        positions: { "wss://a.example.com": { x: 1, y: 2 }, "wss://b.example.com": { x: "no" } },
      }),
    );
    const s = loadSettings();
    expect(s.pubkey).toBeUndefined();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], pubkey: "a".repeat(64) }));
    expect(loadSettings().pubkey).toBeUndefined();
    expect(s.positions).toEqual({ "wss://a.example.com": { x: 1, y: 2 } });
    localStorage.removeItem(SETTINGS_KEY);
  });
});

describe("loadSettings feed", () => {
  it("keeps follow and buzz, migrates the legacy recommend value, drops anything else", () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], feed: "buzz" }));
    expect(loadSettings().feed).toBe("buzz");
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        relays: [{ url: "wss://relay.example.com", on: true }],
        feed: "recommend",
      }),
    );
    expect(loadSettings().feed).toBe("buzz");
    expect(loadSettings().relays).toEqual([{ url: "wss://relay.example.com", on: true }]);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], feed: "follow" }));
    expect(loadSettings().feed).toBe("follow");
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], feed: "public" }));
    expect(loadSettings().feed).toBeUndefined();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], feed: 42 }));
    expect(loadSettings().feed).toBeUndefined();
    localStorage.removeItem(SETTINGS_KEY);
  });
});

describe("loadSettings recommendSeen", () => {
  it("ignores a legacy recommendSeen field instead of saving it back", () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ relays: [], recommendSeen: ["a".repeat(64)] }),
    );
    expect(loadSettings()).not.toHaveProperty("recommendSeen");
    localStorage.removeItem(SETTINGS_KEY);
  });
});

describe("feedMode", () => {
  it("is the single place that decides the current feed", () => {
    const base = { relays: [], positions: {} };
    expect(feedMode(base, true)).toBe("public");
    expect(feedMode(base, false)).toBe("public");
    expect(feedMode({ ...base, feed: "follow" }, true)).toBe("follow");
    expect(feedMode({ ...base, feed: "buzz" }, true)).toBe("buzz");
    expect(feedMode({ ...base, feed: "buzz" }, false)).toBe("public");
    expect(feedMode({ ...base, feed: "follow" }, false)).toBe("follow");
    expect(feedMode({ ...base, feed: "follow" }, true, false)).toBe("public");
    expect(feedMode({ ...base, feed: "follow" }, false, false)).toBe("public");
  });

  it("offers follow only with a key or a login UI", () => {
    const base = { relays: [], positions: {} };
    expect(followAvailable(base, false)).toBe(false);
    expect(followAvailable(base, true)).toBe(true);
    expect(followAvailable({ ...base, pubkey: "a".repeat(64) }, false)).toBe(true);
    expect(followAvailable({ ...base, pubkey: "a".repeat(64) }, true)).toBe(true);
  });

  it("isFollowFeed only matches the follow feed", () => {
    const base = { relays: [], positions: {} };
    expect(isFollowFeed(base)).toBe(false);
    expect(isFollowFeed({ ...base, feed: "follow" })).toBe(true);
    expect(isFollowFeed({ ...base, feed: "buzz" })).toBe(false);
  });
});

describe("legacy pubkey preservation", () => {
  it("scrubs legacy followees and unknown fields on load", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ relays: [], positions: {}, followees: ["a".repeat(64)], unknown: 1 }),
    );
    loadSettings();
    expect(warn).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}")).not.toHaveProperty("followees");
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}")).not.toHaveProperty("unknown");
    localStorage.removeItem(SETTINGS_KEY);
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
      expect(loadSettings().relays).toEqual([{ url: "wss://a.example.com", on: true }]);
      loadSettings();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to save settings",
        expect.objectContaining({ message: "quota" }),
      );
      state.fail = false;
      loadSettings();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}")).not.toHaveProperty("unknown");
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], positions: {}, unknown: 1 }));
      state.fail = true;
      loadSettings();
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      setItem.mockRestore();
      warn.mockRestore();
      localStorage.removeItem(SETTINGS_KEY);
    }
  });

  it("keeps a pre-migration pubkey through an embed save", () => {
    const pk = "c".repeat(64);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], positions: {}, pubkey: pk }));
    const loaded = loadSettings();
    expect(loaded.pubkey).toBeUndefined();
    expect(loaded.legacyPubkey).toBe(pk);
    const out = persistedSettings(
      { relays: [], positions: {}, pubkey: "d".repeat(64) },
      {},
      loaded,
    );
    expect(out.pubkey).toBe(pk);
    localStorage.removeItem(SETTINGS_KEY);
  });

  it("does not persist positions for attribute relays", () => {
    const settings = {
      relays: [{ url: "wss://host.example.com", on: true }],
      positions: {
        "wss://host.example.com": { x: 1, y: 1 },
        "wss://user.example.com": { x: 2, y: 2 },
      },
    };
    const stored = {
      relays: [{ url: "wss://user.example.com", on: true }],
      positions: { "wss://user.example.com": { x: 2, y: 2 } },
    };
    const out = persistedSettings(settings, { relays: settings.relays }, stored);
    expect(out.positions).toEqual({ "wss://user.example.com": { x: 2, y: 2 } });
  });
});
