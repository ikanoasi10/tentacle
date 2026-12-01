import { defineConfig } from "vite-plus";

// Library build: an ES module that registers <tentacle-viewer>, for
// embedding in other pages. It contains only this project's code; the
// packages it imports are resolved by the host page's import map from
// a CDN, so the file stays free of third-party code. Kept separate
// from the app build so the dev server config stays untouched.
export default defineConfig({
  build: {
    lib: {
      entry: "src/viewer.ts",
      formats: ["es"],
      fileName: () => "tentacle-viewer.js",
    },
    outDir: "dist-lib",
    rollupOptions: {
      external: [/^nostr-tools\//, /^@ui-sdk\/web\//],
      output: { inlineDynamicImports: true },
    },
  },
});
