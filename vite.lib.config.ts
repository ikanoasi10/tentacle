import { defineConfig } from "vite-plus";

// Library build: a self-contained ES module that registers
// <tentacle-viewer>, for embedding in other pages. Kept separate
// from the app build so the dev server config stays untouched.
export default defineConfig({
  build: {
    lib: {
      entry: "src/viewer/viewer.ts",
      formats: ["es"],
      fileName: () => "tentacle-viewer.js",
    },
    outDir: "dist-lib",
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
});
