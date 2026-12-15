import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("mutator.accepted.json", () => {
  it("points at locations that still exist, without duplicates", () => {
    const out = execFileSync("node", ["scripts/check-accepted.mjs"], { encoding: "utf8" });
    expect(out).toContain("all locations exist");
  });
});
