import { defineConfig } from "vite-plus";

// Library build: a self-contained ES module registering
// <tentacle-viewer> alone. The host layer is internal to the
// official page and the napplet, so it is not built for embedding.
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
