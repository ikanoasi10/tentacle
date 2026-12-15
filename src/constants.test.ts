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
  RECOMMEND_BACKFILL_BELOW,
  RECOMMEND_DISCOVERY_EVERY,
  RECOMMEND_DISCOVERY_REACTIONS,
  RECOMMEND_DISCOVERY_WINDOW_SEC,
  RECOMMEND_DRIP_MS,
  RECOMMEND_FETCH_CONCURRENCY,
  RECOMMEND_FRESH_BUCKET_SEC,
  RECOMMEND_FUTURE_SKEW_SEC,
  RECOMMEND_MAIN_MIN_REACTIONS,
  RECOMMEND_MAX_CARDS,
  RECOMMEND_MAX_WINDOW_SEC,
  RECOMMEND_NOTE_CHUNK,
  RECOMMEND_NOTE_ID_BUDGET,
  RECOMMEND_NOTE_ID_LIMIT,
  RECOMMEND_POOL_CAP,
  RECOMMEND_QUERY_TIMEOUT_MS,
  RECOMMEND_REACTION_BUDGET,
  RECOMMEND_REACTION_BUDGET_SAVER,
  RECOMMEND_REACTION_LIMIT,
  RECOMMEND_REACTION_LIMIT_SAVER,
  RECOMMEND_REFETCH_AFTER_MS,
  RECOMMEND_RECENT_BUCKET_SEC,
  RECOMMEND_REFETCH_AFTER_SAVER_MS,
  RECOMMEND_REPLAY_CAP,
  RECOMMEND_WINDOW_SEC,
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

  it("sets the recommend windows and frames", () => {
    expect(RECOMMEND_WINDOW_SEC).toBe(21_600);
    expect(RECOMMEND_MAX_WINDOW_SEC).toBe(86_400);
    expect(RECOMMEND_DISCOVERY_WINDOW_SEC).toBe(43_200);
    expect(RECOMMEND_FUTURE_SKEW_SEC).toBe(300);
    expect(RECOMMEND_MAIN_MIN_REACTIONS).toBe(2);
    expect(RECOMMEND_DISCOVERY_REACTIONS).toBe(1);
    expect(RECOMMEND_DISCOVERY_EVERY).toBe(5);
    expect(RECOMMEND_MAX_CARDS).toBe(2);
    expect(RECOMMEND_FRESH_BUCKET_SEC).toBe(21_600);
    expect(RECOMMEND_RECENT_BUCKET_SEC).toBe(43_200);
    expect(RECOMMEND_REPLAY_CAP).toBe(16);
  });

  it("sets the recommend pool and fetch budgets", () => {
    expect(RECOMMEND_POOL_CAP).toBe(1_000);
    expect(RECOMMEND_BACKFILL_BELOW).toBe(30);
    expect(RECOMMEND_REACTION_BUDGET).toBe(6_000);
    expect(RECOMMEND_REACTION_BUDGET_SAVER).toBe(900);
    expect(RECOMMEND_REACTION_LIMIT).toBe(1_000);
    expect(RECOMMEND_REACTION_LIMIT_SAVER).toBe(300);
    expect(RECOMMEND_FETCH_CONCURRENCY).toBe(3);
    expect(RECOMMEND_NOTE_CHUNK).toBe(200);
    expect(RECOMMEND_NOTE_ID_BUDGET).toBe(1_000);
    expect(RECOMMEND_NOTE_ID_LIMIT).toBe(1_000);
    expect(RECOMMEND_QUERY_TIMEOUT_MS).toBe(10_000);
  });

  it("sets recommend drip and refetch timings", () => {
    expect(RECOMMEND_DRIP_MS).toBe(6_000);
    expect(RECOMMEND_REFETCH_AFTER_MS).toBe(900_000);
    expect(RECOMMEND_REFETCH_AFTER_SAVER_MS).toBe(1_800_000);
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
