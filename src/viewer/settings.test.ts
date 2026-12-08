// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { SETTINGS_KEY } from "../constants";
import { loadSettings } from "./settings";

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
