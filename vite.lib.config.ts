import { defineConfig } from "vite-plus";
import { cdnGuard, cdnPath } from "./cdn";

// Library build: an ES module that registers <tentacle-viewer>, for
// embedding in other pages. It contains only this project's code; the
// packages it imports are rewritten to CDN URLs (see cdn.ts), so the
// file stays free of third-party code and embedding needs no import
// map. Kept separate from the app build so the dev server config
// stays untouched.
export default defineConfig({
  plugins: [cdnGuard()],
  build: {
    lib: {
      entry: "src/viewer/viewer.ts",
      formats: ["es"],
      fileName: () => "tentacle-viewer.js",
    },
    outDir: "dist-lib",
    rollupOptions: {
      external: [/^nostr-tools\//, /^@ui-sdk\/web\//, /^@ui-sdk\/core$/],
      output: { inlineDynamicImports: true, paths: cdnPath },
    },
  },
});
