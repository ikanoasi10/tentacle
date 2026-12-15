import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("mutator.accepted.json", () => {
  it("has no drift or duplicate warnings beyond the baseline", () => {
    const script = fileURLToPath(new URL("../scripts/check-accepted.mjs", import.meta.url));
    const out = execFileSync("node", [script], { cwd: tmpdir(), encoding: "utf8" });
    expect(out).toContain("all locations exist");
    expect(out).toContain("known drift warnings");
  });
});
