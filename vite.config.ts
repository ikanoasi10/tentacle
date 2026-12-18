import process from "node:process";
import { defineConfig } from "vite-plus";

const TIMER_GLOBALS = ["setTimeout", "setInterval", "clearTimeout", "clearInterval"] as const;

const timerMessage =
  "Use scheduleTimeout/scheduleInterval/cancelTimeout/cancelInterval from src/core/schedule.ts instead.";

export default defineConfig({
  lint: {
    jsPlugins: ["./lint/functional-rules.mjs", "./lint/generation-rules.mjs"],
    options: {
      typeAware: true,
    },
    rules: {
      "functional/no-let": "error",
      "functional/no-loop-statements": "error",
      "generation/consistent-comparison": "error",
      "no-unused-vars": "error",
      "no-restricted-globals": [
        "error",
        ...TIMER_GLOBALS.map((name) => ({ name, message: timerMessage })),
      ],
      "no-restricted-properties": [
        "error",
        ...["window", "globalThis"].flatMap((object) =>
          TIMER_GLOBALS.map((property) => ({
            object,
            property,
            message: timerMessage,
          })),
        ),
      ],
      "typescript/no-restricted-types": [
        "error",
        {
          types: {
            NostrEvent: {
              message:
                "Use EventBody outside the signed-event boundary (src/core/pool.ts, src/core/query.ts, src/core/text.ts).",
            },
          },
        },
      ],
      "unicorn/no-abusive-eslint-disable": "error",
      "typescript/no-floating-promises": "error",
      "typescript/no-implied-eval": "error",
      "typescript/no-meaningless-void-operator": "error",
      "typescript/unbound-method": "error",
      // String spread counts code points by design (readable length, glyphs).
      "typescript/no-misused-spread": "off",
    },
    overrides: [
      {
        files: ["src/core/schedule.ts", "scripts/resolve-targets.mjs"],
        rules: {
          "no-restricted-globals": "off",
          "no-restricted-properties": "off",
        },
      },
      {
        files: [
          "src/core/text.ts",
          "src/core/pool.ts",
          "src/core/query.ts",
          "src/core/verified.ts",
          "src/napplet/nap-pool.ts",
          "src/napplet/types.ts",
          "src/types.ts",
        ],
        rules: {
          "typescript/no-restricted-types": "off",
        },
      },
      {
        files: ["**/*.test.ts"],
        rules: {
          "functional/no-let": "off",
          "functional/no-loop-statements": "off",
          "generation/consistent-comparison": "off",
          "no-restricted-globals": "off",
          "no-restricted-properties": "off",
          "typescript/no-restricted-types": "off",
          "typescript/no-implied-eval": "off",
          "typescript/unbound-method": "off",
        },
      },
      {
        files: ["src/viewer/test-stubs.ts"],
        rules: {
          "typescript/unbound-method": "off",
        },
      },
    ],
  },
  // The site is served from a subpath (GitHub Pages), so asset URLs
  // in the build must be relative.
  base: "./",
  server: {
    // No machine address is committed; the serving host opts in via DEV_HOST.
    host: process.env.DEV_HOST ?? "127.0.0.1",
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
});
