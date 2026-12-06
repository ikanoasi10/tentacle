import { defineConfig } from "vitest/config";

// Mutator-only vitest config: the jsdom suites (viewer.test.ts,
// cards.test.ts, about.test.ts, hosted.test.ts, napplet/flavor.test.ts,
// napplet/storage-bridge.test.ts, pwa.test.ts, viewer/wake-lock.test.ts)
// break mutator-vitest's
// setup resolution and cover no mutation target, so mutator runs without them.
export default defineConfig({
  test: {
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "src/viewer/viewer.test.ts",
      "src/viewer/cards.test.ts",
      "src/viewer/about.test.ts",
      "src/viewer/hosted.test.ts",
      "src/napplet/flavor.test.ts",
      "src/napplet/storage-bridge.test.ts",
      "src/pwa.test.ts",
      "src/viewer/wake-lock.test.ts",
      "src/viewer/boot.test.ts",
      "src/viewer/boot-ready.test.ts",
    ],
  },
});
