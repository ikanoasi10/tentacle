import { describe, expect, it } from "vitest";

import { DB_NAME, MISS_TTL_MS, PROFILE_TTL_MS } from "./constants";

describe("constants", () => {
  it("sets the profile cache TTL to 24 hours", () => {
    expect(PROFILE_TTL_MS).toBe(86_400_000);
  });

  it("sets the profile miss TTL to 6 hours", () => {
    expect(MISS_TTL_MS).toBe(21_600_000);
  });

  it("names the IndexedDB database tentacle", () => {
    expect(DB_NAME).toBe("tentacle");
  });
});
