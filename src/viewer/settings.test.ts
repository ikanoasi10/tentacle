// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { SETTINGS_KEY } from "../constants";
import { loadSettings, onRelays, persistedSettings, RECOMMEND_SEEN_CAP } from "./settings";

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
      { relays: settings.relays, pubkey: settings.pubkey, theme: settings.theme },
      stored,
    );
    expect(out.relays).toEqual(stored.relays);
    expect(out.pubkey).toBe(stored.pubkey);
    expect(out.theme).toBe(stored.theme);
  });

  it("does not save host-added relays", () => {
    const settings = {
      relays: [
        { url: "wss://user.example.com", on: true },
        { url: "wss://host.example.com", on: true },
      ],
      positions: {},
    };
    const stored = { relays: [{ url: "wss://user.example.com", on: true }], positions: {} };
    const out = persistedSettings(settings, { addedRelays: ["wss://host.example.com"] }, stored);
    expect(out.relays).toEqual(stored.relays);
  });

  it("saves current values without host config", () => {
    const settings = { relays: [{ url: "wss://user.example.com", on: true }], positions: {} };
    expect(persistedSettings(settings, {}, { relays: [], positions: {} }).relays).toEqual(
      settings.relays,
    );
  });
});

describe("loadSettings pubkey and positions", () => {
  it("drops an invalid pubkey and invalid positions", () => {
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
    expect(loadSettings().pubkey).toBe("a".repeat(64));
    expect(s.positions).toEqual({ "wss://a.example.com": { x: 1, y: 2 } });
    localStorage.removeItem(SETTINGS_KEY);
  });
});

describe("loadSettings feed", () => {
  it("keeps follow and recommend, drops anything else", () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], feed: "recommend" }));
    expect(loadSettings().feed).toBe("recommend");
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
  it("keeps valid event ids, drops invalid and duplicate ones", () => {
    const a = "a".repeat(64);
    const b = "b".repeat(64);
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ relays: [], recommendSeen: [a, "not-an-id", b, a, 42, "A".repeat(64)] }),
    );
    expect(loadSettings().recommendSeen).toEqual([a, b]);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], recommendSeen: "nope" }));
    expect(loadSettings().recommendSeen).toBeUndefined();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [] }));
    expect(loadSettings().recommendSeen).toBeUndefined();
    localStorage.removeItem(SETTINGS_KEY);
  });

  it("caps the list at the newest entries", () => {
    const ids = Array.from({ length: RECOMMEND_SEEN_CAP + 5 }, (_, i) =>
      i.toString(16).padStart(64, "0"),
    );
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ relays: [], recommendSeen: ids }));
    const seen = loadSettings().recommendSeen ?? [];
    expect(seen).toHaveLength(RECOMMEND_SEEN_CAP);
    expect(seen[0]).toBe(ids[5]);
    expect(seen[seen.length - 1]).toBe(ids[ids.length - 1]);
    localStorage.removeItem(SETTINGS_KEY);
  });
});
