import { defineConfig } from "vitest/config";

// Mutator-only vitest config: the jsdom suites (viewer.test.ts,
// cards.test.ts) break mutator-vitest's setup resolution and cover
// no mutation target, so mutator runs without them.
export default defineConfig({
  test: {
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "src/viewer/viewer.test.ts",
      "src/viewer/cards.test.ts",
      "src/viewer/about.test.ts",
    ],
  },
});
