import { readdirSync, readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

// Mutator-only vitest config: jsdom suites break mutator-vitest setup
// resolution, so they are excluded. That is also why mutator.config.json
// includes only logic covered by node-environment suites (core, settings,
// state, stage, identity, image-block, custom-theme): cards.ts, viewer.ts
// and host.ts are covered only by jsdom suites, so mutating them would
// measure nothing. Split pure logic out (as stage/image-block were) to
// bring a file into scope. Which
// suites are jsdom is declared by the environment pragma in each file;
// the exclusion is derived from those pragmas, never listed by hand.
function jsdomSuites(dir: string, base: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) return jsdomSuites(`${dir}/${e.name}`, rel);
    if (!e.name.endsWith(".test.ts")) return [];
    const head = readFileSync(`${dir}/${e.name}`, "utf8").slice(0, 200);
    return head.includes("@vitest-environment jsdom") ? [rel] : [];
  });
}

export default defineConfig({
  test: {
    exclude: ["**/node_modules/**", "**/dist/**", ...jsdomSuites("src", "src")],
  },
});
