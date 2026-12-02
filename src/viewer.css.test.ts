import { describe, expect, it } from "vitest";
import { css } from "./viewer.css";

describe("viewer css", () => {
  it("has no unresolved interpolations", () => {
    expect(css).not.toContain("${");
  });

  it("interpolates the fade duration", () => {
    expect(css).toContain("700ms");
  });
});
