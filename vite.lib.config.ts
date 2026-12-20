import { defineConfig } from "vite-plus";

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
