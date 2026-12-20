import { defineConfig } from "vite-plus";

// Auxiliary host kit build: a self-contained ES module with the
// parts for assembling a host around the viewer. It is published
// next to the viewer bundle, separately from the embed surface.
export default defineConfig({
  publicDir: false,
  build: {
    lib: {
      entry: "src/host/entry.ts",
      formats: ["es"],
      fileName: () => "tentacle-host.js",
    },
    outDir: "dist-host",
    emptyOutDir: true,
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
});
