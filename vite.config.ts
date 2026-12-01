import process from "node:process";
import { defineConfig } from "vite-plus";
import { cdnPaths } from "./cdn";

export default defineConfig({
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
  build: {
    rollupOptions: {
      external: [/^nostr-tools\//, /^@ui-sdk\/web\//],
      output: { paths: cdnPaths },
    },
  },
});
