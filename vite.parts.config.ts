import { defineConfig } from "vite-plus";

// Auxiliary parts build: a self-contained ES module with the
// viewer and the individual UI parts a page places around it.
// It is published next to the viewer bundle, separately from
// the embed surface.
export default defineConfig({
  publicDir: false,
  build: {
    lib: {
      entry: "src/host/entry.ts",
      formats: ["es"],
      fileName: () => "tentacle-parts.js",
    },
    outDir: "dist-parts",
    emptyOutDir: true,
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
});
