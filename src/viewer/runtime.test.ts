import { describe, expect, it } from "vitest";
import { browserRuntime, embedRuntime } from "./runtime";

describe("viewer runtimes", () => {
  it("keeps the embed off relays the attribute did not name", () => {
    expect(embedRuntime.lookupEnabled).toBe(false);
    expect(embedRuntime.directProfileFetch).toBe(false);
  });

  it("lets the official host use lookup and direct profile fetches", () => {
    expect(browserRuntime.lookupEnabled).toBe(true);
    expect(browserRuntime.directProfileFetch).toBe(true);
  });
});
