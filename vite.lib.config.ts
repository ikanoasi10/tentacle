import { defineConfig } from "vite-plus";

// Library build: a self-contained ES module registering
// <tentacle-viewer> alone. The host layer is not part of the embed
// surface; its UI parts are built separately as an auxiliary kit.
export default defineConfig({
  build: {
    lib: {
      entry: "src/viewer/entry.ts",
      formats: ["es"],
      fileName: () => "tentacle-viewer.js",
    },
    outDir: "dist-lib",
    emptyOutDir: true,
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
});
