import { defineConfig } from "vite-plus";

export default defineConfig({
  publicDir: false,
  build: {
    lib: {
      entry: "src/host/parts/parts.ts",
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
