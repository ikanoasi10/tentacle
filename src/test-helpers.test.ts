import { describe, expect, it } from "vitest";

import { hex64 } from "./test-helpers";

describe("hex64", () => {
  it("repeats one hex digit to 64 characters", () => {
    expect(hex64("a")).toBe("a".repeat(64));
    expect(hex64("A")).toBe("A".repeat(64));
    expect(hex64("0")).toBe("0".repeat(64));
  });

  it("rejects anything that is not one hex digit", () => {
    expect(() => hex64("")).toThrow();
    expect(() => hex64("ab")).toThrow();
    expect(() => hex64("g")).toThrow();
  });
});
