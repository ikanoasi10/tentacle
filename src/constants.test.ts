import { describe, expect, it } from "vitest";

import {
  ABOUT_LICENCE_LABEL,
  ABOUT_LICENCE_NAME,
  ABOUT_LICENSE_PATH,
  ABOUT_NAME,
  ABOUT_VERSION_LABEL,
  COMMIT_SHA,
  COMMIT_URL,
  DB_NAME,
  LICENSE_URL,
  LOOKUP_RELAYS,
  MISS_TTL_MS,
  PROFILE_TTL_MS,
  REACTION_EASING,
  RECOMMEND_DRIP_MS,
  RECOMMEND_FETCH_MIN_INTERVAL_MS,
  RECOMMEND_REFETCH_AFTER_MS,
  SETTINGS_KEY,
} from "./constants";

describe("constants", () => {
  it("sets recommend refetch timings", () => {
    expect(RECOMMEND_DRIP_MS).toBe(6_000);
    expect(RECOMMEND_REFETCH_AFTER_MS).toBe(600_000);
    expect(RECOMMEND_FETCH_MIN_INTERVAL_MS).toBe(300_000);
  });

  it("sets the profile cache TTL to 24 hours", () => {
    expect(PROFILE_TTL_MS).toBe(86_400_000);
  });

  it("sets the profile miss TTL to 6 hours", () => {
    expect(MISS_TTL_MS).toBe(21_600_000);
  });

  it("fixes the settings storage key", () => {
    expect(SETTINGS_KEY).toBe("tentacle-settings");
  });

  it("fixes the about card identity and labels", () => {
    expect(ABOUT_NAME).toBe("Tentacle");
    expect(ABOUT_VERSION_LABEL).toBe("Version");
    expect(ABOUT_LICENCE_LABEL).toBe("Licence");
    expect(ABOUT_LICENCE_NAME).toBe("MIT");
    expect(ABOUT_LICENSE_PATH).toBe("/blob/main/LICENSE");
  });

  it("leaves build info unset outside the Pages build", () => {
    expect(COMMIT_SHA).toBeUndefined();
    expect(COMMIT_URL).toBeUndefined();
    expect(LICENSE_URL).toBeUndefined();
  });

  it("names the IndexedDB database tentacle", () => {
    expect(DB_NAME).toBe("tentacle");
  });
});

describe("LOOKUP_RELAYS", () => {
  it("pins the fixed lookup indexers", () => {
    expect(LOOKUP_RELAYS).toEqual([
      "wss://purplepag.es",
      "wss://user.kindpag.es",
      "wss://indexer.coracle.social",
    ]);
  });
});

describe("REACTION_EASING", () => {
  it("eases out", () => {
    expect(REACTION_EASING).toBe("cubic-bezier(.22,.61,.36,1)");
  });
});
