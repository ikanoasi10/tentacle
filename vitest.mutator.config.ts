import { defineConfig } from "vitest/config";

// Mutator-only vitest config: the jsdom characterization suite
// (src/viewer/viewer.test.ts) breaks mutator-vitest's setup resolution
// and covers no mutation target, so mutator runs without it.
export default defineConfig({
  test: {
    exclude: ["**/node_modules/**", "**/dist/**", "src/viewer/viewer.test.ts"],
  },
});
