import { describe, expect, it } from "vitest";
import { ABOUT_LICENSES_LABEL } from "../constants";
import { licenses } from "./licenses.generated";

describe("bundled licenses", () => {
  it("labels the About licenses row", () => {
    expect(ABOUT_LICENSES_LABEL).toBe("3rd-party licenses");
  });

  it("carries name, version, license and text for every bundled package", () => {
    expect(licenses.length).toBeGreaterThan(0);
    for (const lic of licenses) {
      expect(lic.name).not.toBe("");
      expect(lic.version).not.toBe("");
      expect(lic.license).not.toBe("");
      expect(lic.text).not.toBe("");
    }
    expect(licenses.map((l) => l.name)).toContain("nostr-tools");
  });
});
