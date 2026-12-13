import { existsSync, globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, root), "utf8");
const config = JSON.parse(read("mutator.config.json")) as {
  include: string[];
  exclude: string[];
};
const accepted = JSON.parse(read("mutator.accepted.json")) as Record<string, { where: string }>;
const included = new Set(config.include.flatMap((pattern) => globSync(pattern)));
const excluded = new Set(config.exclude.flatMap((pattern) => globSync(pattern)));

describe("mutation targets", () => {
  it("every include and exclude pattern matches a file", () => {
    for (const pattern of [...config.include, ...config.exclude]) {
      expect(globSync(pattern).length, pattern).toBeGreaterThan(0);
    }
  });

  it("every accepted entry points at a targeted file", () => {
    for (const { where } of Object.values(accepted)) {
      const file = where.split(":")[0] ?? "";
      expect(existsSync(file), where).toBe(true);
      expect(included.has(file), where).toBe(true);
      expect(excluded.has(file), where).toBe(false);
    }
  });
});
