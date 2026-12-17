import process from "node:process";
import { defineConfig } from "vite-plus";

export default defineConfig({
  lint: {
    jsPlugins: ["./lint/functional-rules.mjs"],
    rules: {
      "functional/no-let": "error",
      "functional/no-loop-statements": "error",
      "no-unused-vars": "error",
    },
    overrides: [
      {
        files: ["**/*.test.ts"],
        rules: {
          "functional/no-let": "off",
          "functional/no-loop-statements": "off",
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
