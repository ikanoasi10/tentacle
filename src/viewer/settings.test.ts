// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { SETTINGS_KEY } from "../constants";
import { loadSettings, onRelays } from "./settings";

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
  it("resets to defaults for legacy stored settings", () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ relays: ["wss://a.example.com"], removed: [], theme: "dark" }),
    );
    expect(loadSettings()).toEqual({ relays: [], positions: {} });
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ relays: [], removed: ["wss://a.example.com"], theme: "dark" }),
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
          { url: 42, on: true },
          { url: "wss://e.example.com" },
        ],
      }),
    );
    const s = loadSettings();
    expect(s.relays).toEqual([
      { url: "wss://a.example.com", on: true },
      { url: "wss://b.example.com", on: false },
      { url: "wss://e.example.com", on: false },
    ]);
    expect(onRelays(s)).toEqual(["wss://a.example.com"]);
  });
});
