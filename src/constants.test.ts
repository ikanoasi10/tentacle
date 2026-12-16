import { describe, expect, it } from "vitest";

import {
  ABOUT_LICENCE_LABEL,
  ABOUT_LICENCE_NAME,
  ABOUT_LICENSE_PATH,
  ABOUT_NAME,
  ABOUT_VERSION_LABEL,
  AUTHOR_LIST_FRESH_MS,
  COMMIT_SHA,
  COMMIT_URL,
  DB_NAME,
  KIND_CONTACTS,
  KIND_DELETE,
  KIND_NOTE,
  KIND_PROFILE,
  KIND_REACTION,
  KIND_RELAY_LIST,
  LICENSE_URL,
  LOOKUP_RELAYS,
  MISS_TTL_MS,
  PROFILE_TTL_MS,
  REACTION_EASING,
  BUZZ_BACKFILL_BELOW,
  BUZZ_DISCOVERY_EVERY,
  BUZZ_DISCOVERY_REACTIONS,
  BUZZ_DISCOVERY_WINDOW_SEC,
  BUZZ_DRIP_MS,
  BUZZ_FETCH_CONCURRENCY,
  BUZZ_FRESH_BUCKET_SEC,
  BUZZ_FUTURE_SKEW_SEC,
  BUZZ_MAIN_MIN_REACTIONS,
  BUZZ_MAX_CARDS,
  BUZZ_MAX_WINDOW_SEC,
  BUZZ_NOTE_CHUNK,
  BUZZ_NOTE_ID_BUDGET,
  BUZZ_NOTE_ID_LIMIT,
  BUZZ_POOL_CAP,
  BUZZ_QUERY_TIMEOUT_MS,
  BUZZ_REACTION_BUDGET,
  BUZZ_REACTION_BUDGET_SAVER,
  BUZZ_REACTION_LIMIT,
  BUZZ_REACTION_LIMIT_SAVER,
  BUZZ_REFETCH_AFTER_MS,
  BUZZ_RECENT_BUCKET_SEC,
  BUZZ_REFETCH_AFTER_SAVER_MS,
  BUZZ_REPLAY_CAP,
  BUZZ_WINDOW_SEC,
  SETTINGS_KEY,
} from "./constants";

describe("constants", () => {
  it("sets the event kinds used by live subscriptions", () => {
    expect(KIND_PROFILE).toBe(0);
    expect(KIND_NOTE).toBe(1);
    expect(KIND_CONTACTS).toBe(3);
    expect(KIND_DELETE).toBe(5);
    expect(KIND_REACTION).toBe(7);
    expect(KIND_RELAY_LIST).toBe(10002);
  });

  it("sets the buzz windows and frames", () => {
    expect(BUZZ_WINDOW_SEC).toBe(21_600);
    expect(BUZZ_MAX_WINDOW_SEC).toBe(86_400);
    expect(BUZZ_DISCOVERY_WINDOW_SEC).toBe(43_200);
    expect(BUZZ_FUTURE_SKEW_SEC).toBe(300);
    expect(BUZZ_MAIN_MIN_REACTIONS).toBe(2);
    expect(BUZZ_DISCOVERY_REACTIONS).toBe(1);
    expect(BUZZ_DISCOVERY_EVERY).toBe(5);
    expect(BUZZ_MAX_CARDS).toBe(2);
    expect(BUZZ_FRESH_BUCKET_SEC).toBe(21_600);
    expect(BUZZ_RECENT_BUCKET_SEC).toBe(43_200);
    expect(BUZZ_REPLAY_CAP).toBe(16);
  });

  it("sets the buzz pool and fetch budgets", () => {
    expect(BUZZ_POOL_CAP).toBe(1_000);
    expect(BUZZ_BACKFILL_BELOW).toBe(30);
    expect(BUZZ_REACTION_BUDGET).toBe(6_000);
    expect(BUZZ_REACTION_BUDGET_SAVER).toBe(900);
    expect(BUZZ_REACTION_LIMIT).toBe(1_000);
    expect(BUZZ_REACTION_LIMIT_SAVER).toBe(300);
    expect(BUZZ_FETCH_CONCURRENCY).toBe(3);
    expect(BUZZ_NOTE_CHUNK).toBe(200);
    expect(BUZZ_NOTE_ID_BUDGET).toBe(1_000);
    expect(BUZZ_NOTE_ID_LIMIT).toBe(1_000);
    expect(BUZZ_QUERY_TIMEOUT_MS).toBe(10_000);
  });

  it("sets buzz drip and refetch timings", () => {
    expect(BUZZ_DRIP_MS).toBe(6_000);
    expect(BUZZ_REFETCH_AFTER_MS).toBe(300_000);
    expect(BUZZ_REFETCH_AFTER_SAVER_MS).toBe(600_000);
  });

  it("sets the profile cache TTL to 24 hours", () => {
    expect(PROFILE_TTL_MS).toBe(86_400_000);
  });

  it("sets the author list freshness window for line judgement to 7 days", () => {
    expect(AUTHOR_LIST_FRESH_MS).toBe(604_800_000);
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
    expect(REACTION_EASING).toBe("cubic-bezier(.25,.55,.36,1)");
  });
});
