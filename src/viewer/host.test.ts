import { describe, expect, it } from "vitest";
import { ABOUT_LICENSES_LABEL } from "../constants";
import { hostLicenses } from "./host";

describe("bundled licenses", () => {
  it("labels the About licenses row", () => {
    expect(ABOUT_LICENSES_LABEL).toBe("Third-party licenses");
  });

  it("carries name, version, license and text for every bundled package", () => {
    const list = hostLicenses();
    expect(list.length).toBeGreaterThan(0);
    for (const lic of list) {
      expect(lic.name).not.toBe("");
      expect(lic.version).not.toBe("");
      expect(lic.license).not.toBe("");
      expect(lic.text).not.toBe("");
    }
    expect(list.map((l) => l.name)).toContain("nostr-tools");
  });
});
