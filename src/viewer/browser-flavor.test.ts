import { describe, expect, it } from "vitest";
import { RelayPool } from "../core/pool";
import { browserFlavor } from "./browser-flavor";

describe("browser flavor", () => {
  it("carries the standalone capabilities", () => {
    expect(browserFlavor.hosted).toBe(false);
    expect(browserFlavor.hasStorage).toBe(false);
    expect(browserFlavor.buildLabel).toBeUndefined();
    expect(browserFlavor.openExternal).toBeUndefined();
    expect(browserFlavor.resolveImage).toBeUndefined();
    expect(browserFlavor.createPool()).toBeInstanceOf(RelayPool);
  });
});
