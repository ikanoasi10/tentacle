import { describe, expect, it } from "vitest";
import { RelayPool } from "../core/pool";
import { browserFlavor } from "./browser-flavor";

describe("browser flavor", () => {
  it("carries the standalone capabilities", () => {
    expect(browserFlavor.stageClass).toBeUndefined();
    expect(browserFlavor.buildLabel).toBeUndefined();
    expect(browserFlavor.emptyHint).toBe(true);
    expect(browserFlavor.discoverNodes).toBe(false);
    expect(browserFlavor.relayListOnly).toBe(false);
    expect(browserFlavor.directProfileFetch).toBe(true);
    expect(browserFlavor.openExternal).toBeUndefined();
    expect(browserFlavor.resolveImage).toBeUndefined();
    expect(browserFlavor.createPool()).toBeInstanceOf(RelayPool);
  });
});
